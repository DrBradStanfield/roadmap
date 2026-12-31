package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.record.SaveResult.NotConfirmed
import com.drstanfield.healthroadmap.record.SaveResult.Refused
import com.drstanfield.healthroadmap.record.SaveResult.Saved
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val DAY = "2026-10-20"

/** US-83 AC5. Trying again after a write that reached the file and may not have reached the disk. */
class NotConfirmedTest {
    private val stage = StoreStage("NotConfirmedTest").apply { record.writeText(StoreStage.sample) }
    private val disk = stage.disk
    private val drinks = EngineEdit.Alcohol("drinks")
    private val alcohol get() = Regex("\"alcohol\":\"(\\w+)\"").find(stage.record.readText())?.groupValues?.get(1)

    /** The three ways a page asks again for what the record holds. */
    private val again = mapOf<String, suspend RecordStore.(Seen) -> SaveResult>(
        "the same edit" to { save(drinks, it) },
        "an edit worked out in its turn" to { seen -> save(seen) { Result.success(null) } },
        "an answer the page found there" to { confirm(it) },
    )

    @After
    fun leave() {
        stage.clear()
    }

    private suspend fun RecordStore.leavesItUnconfirmed(): Seen {
        val seen = opened().seen
        disk.folderSyncFails = true
        assertEquals(NotConfirmed, save(drinks, seen))
        assertEquals("drinks", alcohol)
        return seen
    }

    /** Whether the store would say Saved with no sync. */
    private suspend fun RecordStore.saysSavedUnsynced(): Boolean {
        disk.folderSyncFails = true
        return (confirm(opened().seen) == Saved).also { disk.folderSyncFails = false }
    }

    @Test
    fun tryingAgainSyncsBeforeItSaysSaved() = runBlocking {
        for ((name, tryAgain) in again) {
            stage.record.writeText(StoreStage.sample)
            disk.folderSyncFails = false
            val store = stage.store()
            val seen = store.leavesItUnconfirmed()
            val text = stage.record.readText()
            repeat(2) { assertEquals("$name, the disk still failing", NotConfirmed, store.tryAgain(seen)) }
            disk.folderSyncFails = false
            val synced = disk.folderSyncs
            assertEquals(name, Saved, store.tryAgain(seen))
            assertTrue("$name, the folder is synced", disk.folderSyncs > synced)
            assertEquals("$name, nothing is saved twice", text to text, stage.record.readText() to store.opened().text)

            val after = disk.recordsWritten to disk.folderSyncs
            disk.folderSyncFails = true
            assertEquals("$name, confirmed now", Saved, store.tryAgain(seen))
            disk.folderSyncFails = false
            assertEquals("$name writes and syncs nothing", after, disk.recordsWritten to disk.folderSyncs)
        }
    }

    @Test
    fun withNothingUnconfirmedNothingIsWrittenOrSynced() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        assertEquals(Saved, store.save(drinks, seen))
        val before = disk.recordsWritten to disk.folderSyncs
        for ((name, tryAgain) in again) assertEquals(name, Saved, store.tryAgain(seen))
        assertEquals(before, disk.recordsWritten to disk.folderSyncs)
    }

    /** With neither unit in the record, it shows its defaults. */
    @Test
    fun theUnitShownChosenAgainIsNotSavedAsAChoice() = runBlocking {
        stage.record.writeText(changed(StoreStage.sample, "profile") { JsonObject(it.jsonObject - "unitSystem" - "lpaUnit") })
        val store = stage.store()
        assertEquals(Saved, store.chooseUnits("weight", "conventional"))
        val (seen, text) = store.opened().let { it.seen to it.text }
        val before = disk.recordsWritten to disk.folderSyncs
        assertEquals(Saved, store.save(EngineEdit.LpaUnit(seen.lpaUnit), seen))
        assertEquals(Saved, store.save(EngineEdit.Units(seen.units), seen))
        assertEquals(Saved, store.chooseUnits("weight", "conventional"))
        assertEquals(before, disk.recordsWritten to disk.folderSyncs)
        assertEquals(text, stage.record.readText())
        assertEquals("a test's own unit stays", mapOf("weight" to "conventional"), store.opened().choices)

        val conventional = store.save(EngineEdit.Units("conventional"), seen)
        assertEquals("Lp(a) still follows the record", Saved to "mg/dL", conventional to store.opened().seen.lpaUnit)
    }

    @Test
    fun anotherConfirmedSaveConfirmsTheOneBeforeIt() = runBlocking {
        val store = stage.store()
        val seen = store.leavesItUnconfirmed()
        disk.folderSyncFails = false
        assertEquals(Saved, store.save(EngineEdit.Add("weight", 80.0, DAY), seen))
        assertTrue(store.saysSavedUnsynced())
    }

    @Test
    fun drawingTheRecordAgainConfirmsNothing() = runBlocking {
        val store = stage.store()
        store.leavesItUnconfirmed()
        store.resume()
        assertFalse(store.saysSavedUnsynced())
        assertEquals(Saved, store.chooseUnits("weight", "conventional"))
        assertFalse(store.saysSavedUnsynced())
        disk.folderSyncFails = true
        disk.isFull = true
        assertTrue(store.save(EngineEdit.Add("weight", 80.0, DAY), store.opened().seen) is SaveResult.NotSaved)
        disk.isFull = false
        assertFalse("a save that failed", store.saysSavedUnsynced())
    }

    /** The bytes are on the disk already, so only the folder has to be synced. */
    @Test
    fun aPhoneThatIsFullMeanwhileCanStillConfirm() = runBlocking {
        val store = stage.store()
        val seen = store.leavesItUnconfirmed()
        disk.isFull = true
        assertEquals(NotConfirmed, store.save(drinks, seen))
        disk.folderSyncFails = false
        assertEquals(Saved, store.save(drinks, seen))
    }

    @Test
    fun anotherWritersRecordInBetweenIsNotTakenForOurs() = runBlocking {
        val store = stage.store()
        val seen = store.leavesItUnconfirmed()
        disk.folderSyncFails = false
        val theirs = changed(StoreStage.sample, "profile") { JsonObject(it.jsonObject + ("birthMonth" to JsonPrimitive(7))) }
        stage.record.writeText(theirs)
        assertEquals("the page's answer is not in it", SaveResult.NotSaved(), store.confirm(seen))
        assertEquals(theirs, store.opened().text)
        assertEquals("the edit is made on theirs", Saved, store.save(drinks, seen))
        assertEquals("drinks" to 7L, alcohol to store.opened().health.screen.myData.profile.birthMonth)

        stage.record.writeText(theirs)
        disk.folderSyncFails = true
        assertEquals(NotConfirmed, store.save(EngineEdit.Profile(sex = "female"), seen))
        val both = changed(stage.record.readText(), "profile") { JsonObject(it.jsonObject + ("birthMonth" to JsonPrimitive(8))) }
        stage.record.writeText(both)
        assertEquals("theirs holds the answer, and may not be on the disk", NotConfirmed, store.save(EngineEdit.Profile(sex = "female"), seen))
        disk.folderSyncFails = false
        assertEquals(Saved, store.save(EngineEdit.Profile(sex = "female"), seen))
        assertEquals(both, stage.record.readText())
    }

    /** This store's own writes are all confirmed. It did not see the other writer's reach the disk. */
    @Test
    fun anAnswerAnotherWriterSavedIsSyncedBeforeItIsCalledSaved() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        val theirs = changed(StoreStage.sample, "profile") { JsonObject(it.jsonObject + ("alcohol" to JsonPrimitive("drinks"))) }
        stage.record.writeText(theirs)
        disk.folderSyncFails = true
        assertEquals(NotConfirmed, store.save(drinks, seen))
        disk.folderSyncFails = false
        assertEquals(Saved, store.save(drinks, seen))
        assertEquals(theirs, stage.record.readText())
    }

    @Test
    fun anEraseInBetweenSavesNothing() = runBlocking {
        for (elsewhere in listOf(false, true)) for ((name, tryAgain) in again - "an edit worked out in its turn") {
            stage.record.writeText(StoreStage.sample)
            disk.folderSyncFails = false
            val store = stage.store()
            val seen = store.leavesItUnconfirmed()
            disk.folderSyncFails = false
            if (elsewhere) {
                stage.record.writeText(changed(StoreStage.sample, "meta") { JsonObject(it.jsonObject + ("eraseEpoch" to JsonPrimitive(1))) })
            } else {
                assertEquals(Erase.Finished(EraseOutcome.Deleted), store.erases())
                store.seenIt()
            }
            val erased = stage.record.readText()
            val said = store.tryAgain(seen)
            assertTrue("$name says $said", said is Refused || said is SaveResult.NotSaved)
            assertEquals(name, erased, stage.record.readText())
            assertEquals(name, erased, store.opened().text)
        }
    }

    @Test
    fun anEraseAndAMovedRecordThatWereNotConfirmedAreNotTakenAsSaved() = runBlocking {
        val store = stage.store()
        store.opened()
        disk.folderSyncFails = true
        assertEquals(Erase.Finished(EraseOutcome.NotConfirmed), store.erases())
        store.seenIt()
        assertFalse("the erase", store.saysSavedUnsynced())
        assertEquals(Saved, store.confirm(store.opened().seen))
        assertEquals(Erase.Finished(EraseOutcome.Deleted), store.erases())
        store.seenIt()
        assertTrue("an erase that is confirmed", store.saysSavedUnsynced())

        stage.record.writeText(beforeTheMove(StoreStage.sample))
        disk.folderSyncFails = true
        val moved = stage.store()
        assertFalse("the move", moved.opened().text == beforeTheMove(StoreStage.sample))
        assertFalse("the move", moved.saysSavedUnsynced())
    }
}
