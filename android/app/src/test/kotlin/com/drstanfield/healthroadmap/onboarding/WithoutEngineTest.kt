package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseEvent
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.FakeDisk
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreState
import java.io.File
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC5. A store whose native library does not load, as it cannot on this computer. */
class WithoutEngineTest {
    private val store = RecordStore(RecordFile(File("/data/no_backup/Record"), FakeDisk())) { throw UnsatisfiedLinkError("no library") }

    @Test
    fun aLibraryThatDoesNotLoadSaysTheRecordDidNotOpen() = runBlocking {
        val closed = withTimeout(5_000) { store.state.first { it != StoreState.Opening } }
        assertEquals(StoreState.Closed(StoreState.Why.DidNotLoad), closed)
    }

    @Test
    fun withNoEngineNothingIsDeleted() = runBlocking {
        val disk = FakeDisk().apply { files["health-roadmap.json"] = "{".encodeToByteArray() }
        val store = RecordStore(RecordFile(File("/data/no_backup/Record"), disk)) { throw UnsatisfiedLinkError("no library") }
        store.eraser.send(EraseEvent.Asked)
        val ended = withTimeout(5_000) { store.eraser.state.first { it is Erase.Finished } }
        assertEquals(Erase.Finished(EraseOutcome.NotRead), ended)
        assertEquals("{", disk.text())
        assertEquals(StoreState.Closed(StoreState.Why.DidNotLoad), store.state.value)
    }

    @Test
    fun anEditThatCannotBeReadIsNotSaved() = runBlocking {
        val question = Question(WEIGHT, old, blank, Turn(entry = Entry.Saving))
        for (json in listOf("{", """{"kind":"later"}""")) {
            val came = store.carryOut(EntryEffect.SaveAnswer, question) { good.copy(editJson = json) }
            assertEquals(json, EntryEvent.Failed(SharedWords.NOT_SAVED, null), came)
        }
        assertEquals("no edit, and no open record that could hold the answer", EntryEvent.Failed(SharedWords.DID_NOT_LOAD_DETAIL, null), store.carryOut(EntryEffect.SaveAnswer, question) { good.copy(editJson = null) })
    }
}
