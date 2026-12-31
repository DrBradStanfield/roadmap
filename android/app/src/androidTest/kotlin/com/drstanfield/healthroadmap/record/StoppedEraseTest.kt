package com.drstanfield.healthroadmap.record

import android.content.Context
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunModel
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.rests
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC8. The app's process killed before each step of an erase, then opened again. A killed process, not a power cut. */
class StoppedEraseTest {
    private val context: Context = instrumentation.targetContext
    private val place = StoppedSave(context)

    @After
    fun leave() {
        place.reset()
    }

    @Test
    fun aStoppedEraseLeavesTheWholeRecordOrAnEmptyOneThatAsksItsQuestions() = stopAtEveryStep(StoreStage.sample.encodeToByteArray())

    @Test
    fun aStoppedRemovalOfADamagedFileLeavesItsBytesOrANewRecord() = stopAtEveryStep(StoreStage.sample.encodeToByteArray().copyOf(900))

    private fun stopAtEveryStep(old: ByteArray) {
        val readable = old.size > 900
        val record = File(place.folder, "health-roadmap.json")
        val chat = File(place.folder, "chat-history.json")
        val initial = """{"conversations":[{"id":"thread","title":"question","messages":[]}]}"""
        val landed = mutableListOf<Boolean>()
        do {
            place.reset()
            assertTrue(place.folder.mkdir())
            record.writeBytes(old)
            chat.writeText(initial)
            File(place.folder, "unit-choices.json").writeText("""{"weight":"conventional"}""")
            assertTrue("no death", context.startStopped(landed.size, StoppedSave.ERASE).await(60, TimeUnit.SECONDS))

            val at = "step ${landed.size}"
            val bytes = record.readBytes()
            landed += !bytes.contentEquals(old)
            val store = RecordStore(RecordFile(place.folder)) { StoreStage.engine }
            val opened = runBlocking { store.settled() }
            if (landed.last()) {
                assertTrue(at, !chat.readText().contains("question") && chat.readText().contains("\"deleted\":true"))
                assertTrue(at, OnFile(bytes.decodeToString()).isEmpty)
                val first = onMain { FirstRunModel(store) }.also { it.rests() }.state as FirstRun.Asking
                assertEquals(at, listOf(null, null, "", ""), first.question.draft.run { listOf(sex, birth.year, height.box.run { text + feet + inches }, weight.box.text) })
                assertEquals("$at: no test keeps its own units", emptyMap<String, String>(), (opened as StoreState.Ready).record.choices)
            } else if (readable) {
                assertEquals("$at: a whole record is not asked about", FirstRun.Done, onMain { FirstRunModel(store) }.also { it.rests() }.state)
            } else {
                assertTrue(at, opened is StoreState.Closed)
            }
            if (!landed.last()) assertEquals(at, initial, chat.readText())
            assertArrayEquals("$at: opening it changes nothing", bytes, record.readBytes())
        } while (!place.finished.exists())

        assertEquals("the old record came back", landed.sorted(), landed)
        assertTrue("$landed", landed.count { it } >= 4 && landed.count { !it } >= 25)
    }
}
