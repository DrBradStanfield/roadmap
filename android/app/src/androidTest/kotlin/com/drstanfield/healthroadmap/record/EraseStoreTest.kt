package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.onboarding.Tour
import com.drstanfield.healthroadmap.record.Erase.Finished
import com.drstanfield.healthroadmap.record.EraseOutcome.Deleted
import com.drstanfield.healthroadmap.record.EraseOutcome.NotConfirmed
import com.drstanfield.healthroadmap.record.EraseOutcome.NotRead
import com.drstanfield.healthroadmap.record.EraseOutcome.NotSaved
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC8. An erase over the real engine, store and file. */
class EraseStoreTest {
    private val stage = StoreStage("erase-store").apply { record.writeText(StoreStage.sample) }
    private val mark = File(stage.folder, "first-run")
    private val choices = File(stage.folder, "unit-choices.json")
    private val disk = stage.disk
    private val onFile get() = OnFile(stage.record.readText())

    @After
    fun leave() {
        stage.clear()
    }

    private fun weight(value: Double) = EngineEdit.Add("weight", value, "2026-10-20")

    @Test
    fun deletingClearsTheTourOnDiskAndInTheOpenStore() = runBlocking {
        val store = stage.store()
        store.opened()
        assertEquals(Tour.New, store.tour.value)
        assertTrue(store.beginFirstRun())
        assertTrue(store.endFirstRun())
        assertTrue(store.tour.value is Tour.Waiting)
        val again = stage.store()
        again.opened()
        assertEquals(store.tour.value, again.tour.value)
        assertEquals(Finished(Deleted), again.erases())
        assertEquals(Tour.New, again.tour.value)
        assertEquals("", RecordFile(stage.folder).tourMark())
    }

    @Test
    fun aValueCountsTowardsTheEndOfTheTourAndAUnitDoesNot() = runBlocking {
        val store = stage.store()
        store.opened()
        store.beginFirstRun()
        store.endFirstRun()
        fun saves() = (store.tour.value as Tour.Active).place.saves
        val other = if (store.opened().seen.units == "si") "conventional" else "si"
        val lpa = if (store.opened().seen.lpaUnit == "mg/dL") "nmol/L" else "mg/dL"
        for (unit in listOf(EngineEdit.Units(other), EngineEdit.LpaUnit(lpa))) {
            assertEquals(SaveResult.Saved, store.save(unit, store.opened().seen))
            assertEquals(0, saves())
        }
        assertEquals(SaveResult.Saved, store.save(weight(80.0), store.opened().seen))
        assertEquals(1, saves())
    }

    @Test
    fun anEraseLeavesAnEmptyRecordThatNamesEveryRowAndKeepsTheUnits() = runBlocking {
        val store = stage.store()
        assertEquals(SaveResult.Saved, store.save(EngineEdit.Units("conventional"), store.opened().seen))
        assertEquals(SaveResult.Saved, store.chooseUnits("weight", "si"))
        val ids = onFile.ids
        val phone = File(stage.folder, "device-id").readText()
        assertTrue(ids.size > 10)

        assertEquals(Finished(Deleted), store.erases())
        assertTrue(onFile.isEmpty)
        assertEquals(1L, onFile.epoch)
        assertTrue("every row is named", onFile.erasedIds.containsAll(ids))
        val shown = store.opened()
        assertEquals(stage.record.readText(), shown.text)
        assertEquals("conventional", units(shown.text))
        assertEquals(emptyMap<String, String>(), shown.choices)
        assertTrue("the questions start again", mark.exists())
        assertEquals(phone, File(stage.folder, "device-id").readText())
        val again = stage.store().opened()
        assertEquals(shown.text to emptyMap<String, String>(), again.text to again.choices)

        store.seenIt()
        assertEquals(SaveResult.Saved, store.save(weight(80.0), shown.seen))
        val later = onFile.ids
        assertEquals(Finished(Deleted), store.erases())
        assertEquals(2L, onFile.epoch)
        assertTrue("the rows of both erases are named", onFile.erasedIds.containsAll(ids + later))
    }

    @Test
    fun uploadFromBeforeEraseCannotWrite() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        store.eraser.send(EraseEvent.Asked)
        assertEquals(Finished(Deleted), store.eraser.rests())
        val (result, outcome) = store.saveUpload(seen, "{}")
        assertEquals(com.drstanfield.healthroadmap.health.SharedWords.CHANGED, (result as SaveResult.Refused).words)
        assertEquals(null, outcome)
        assertEquals(1, disk.recordsWritten)
        assertTrue(onFile.isEmpty)
    }

    @Test
    fun aSaveAskedForBeforeAnEraseGoesWithItAndOneAskedAfterIsRefused() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        val (erasing, go) = CountDownLatch(1) to CountDownLatch(1)
        var locks = 0
        disk.otherWriter = { if (++locks == 2) erasing.countDown().also { go.await() } }
        val before = async(start = CoroutineStart.UNDISPATCHED) { store.save(weight(80.0), seen) }
        store.eraser.send(EraseEvent.Asked)
        assertTrue(erasing.await(20, TimeUnit.SECONDS))
        val after = async(start = CoroutineStart.UNDISPATCHED) { store.save(weight(81.0), seen) }
        go.countDown()
        assertEquals(SaveResult.Saved, before.await())
        assertEquals("Your record changed while this was open, so this was not saved. Close this and enter the value again.", (after.await() as SaveResult.Refused).words)
        assertEquals(Finished(Deleted), store.eraser.rests())
        assertTrue(onFile.isEmpty)
        assertEquals("the save before it was erased too", 2, disk.recordsWritten)
    }

    @Test
    fun aRecordTheAppCannotReadForAnotherReasonIsNeverOfferedForRemoval() = runBlocking {
        val newer = changed(StoreStage.sample, "schemaVersion") { JsonPrimitive(99) }
        for ((name, text) in mapOf("newer" to newer, "newer and malformed" to changed(newer, "measurements") { JsonPrimitive("none") })) refuses(name, text, stage.store(at = text))
    }

    @Test
    fun anEngineThatFailsIsNoReasonToRemoveTheFile() = runBlocking {
        val answers = """HealthEngine.settledJson = () => '{"kind":"failed","ok":false,"reason":"engine-error","message":"no"}'"""
        for ((name, broken) in mapOf("throws" to "HealthEngine.erasePhoneJson = () => { throw new Error('no') }", "answers" to answers)) {
            EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + ";$broken;", EnginePorts()).use { host ->
                refuses(name, StoreStage.sample, RecordStore(RecordFile(stage.folder, disk)) { host })
            }
        }
    }

    @Test
    fun aFileThatCannotBeReadIsNotErased() = runBlocking {
        val store = stage.store()
        store.opened()
        disk.readFails = true
        assertEquals(Finished(NotRead), store.erases())
        disk.readFails = false
        assertEquals(StoreStage.sample, stage.record.readText())
        store.seenIt()
        stage.record.delete()
        assertEquals("the file is gone", Finished(NotRead), store.erases())
        assertFalse(stage.record.exists())
    }

    private fun StoreStage.store(at: String): RecordStore = record.writeText(at).let { store() }

    private suspend fun refuses(name: String, text: String, store: RecordStore) {
        val before = store.settled()
        assertEquals(name, Finished(NotRead), store.erases())
        assertEquals(name, text, stage.record.readText())
        assertEquals(name, before, store.settled())
        assertFalse(name, mark.exists())
        assertEquals(name, 0, disk.recordsWritten)
    }

    private val damaged = mapOf(
        "truncated" to StoreStage.sample.encodeToByteArray().copyOf(900),
        "empty" to ByteArray(0),
        "a malformed list" to changed(StoreStage.sample, "measurements") { JsonPrimitive("none") }.encodeToByteArray(),
        "not UTF-8" to StoreStage.sample.encodeToByteArray() + 0xff.toByte(),
    )

    @Test
    fun aDamagedFileIsAskedAboutFirstAndThenReplacedWithANewRecord() = runBlocking {
        for ((name, bytes) in damaged) {
            mark.delete()
            stage.record.writeBytes(bytes)
            val reminders = File(stage.folder, "reminders").apply { writeText("{}") }
            val store = stage.store()
            val closed = store.settled()
            assertTrue(name, closed is StoreState.Closed)
            assertArrayEquals(name, bytes, (store.erases() as Erase.ConfirmingLocal).bytes)
            store.seenIt()
            assertArrayEquals("$name: Cancel changes nothing", bytes, stage.record.readBytes())
            assertEquals(name, closed to false, store.settled() to mark.exists())

            store.erases()
            assertTrue(reminders.exists())
            assertEquals(name, Finished(Deleted), store.removesDamaged())
            assertEquals(1L, store.eraseCount)
            assertFalse(reminders.exists())
            assertTrue(name, onFile.isEmpty && onFile.epoch == 0L && mark.exists())
            assertEquals(name, stage.record.readText(), store.opened().text)
        }
    }

    @Test
    fun onlyTheVeryBytesAskedAboutAreRemoved() = runBlocking {
        for ((name, other) in mapOf("other damage" to "{".encodeToByteArray(), "a record" to StoreStage.sample.encodeToByteArray())) {
            stage.record.writeBytes(damaged.getValue("truncated"))
            val store = stage.store()
            store.erases()
            stage.record.writeBytes(other)
            assertEquals(name, Finished(NotRead), store.removesDamaged())
            assertArrayEquals(name, other, stage.record.readBytes())

            stage.record.writeBytes(damaged.getValue("truncated"))
            store.seenIt()
            store.erases()
            // Written after the erase has read the file, and before it takes the lock for the record.
            var locks = 0
            disk.otherWriter = { if (++locks == 3) stage.record.writeBytes(other) }
            assertEquals(name, Finished(NotSaved), store.removesDamaged())
            disk.otherWriter = {}
            assertArrayEquals(name, other, stage.record.readBytes())
            assertFalse(name, mark.exists())
        }
    }

    @Test
    fun aRecordAnotherWriterChangedIsShownAndNotErased() = runBlocking {
        val other = changed(StoreStage.sample, "measurements") { JsonArray(emptyList()) }
        val store = stage.store()
        store.opened()
        var locks = 0
        disk.otherWriter = { if (++locks == 3) stage.record.writeText(other) }
        assertEquals(Finished(NotSaved), store.erases())
        disk.otherWriter = {}
        assertEquals(other, stage.record.readText())
        assertEquals(other, store.opened().text)
    }

    @Test
    fun aStepThatFailsDeletesNothingAndTakesBackWhatCameBefore() = runBlocking {
        val store = stage.store()
        assertEquals(SaveResult.Saved, store.chooseUnits("weight", "conventional"))
        val kept = choices.readText()
        val before = store.opened()
        val steps = listOf<Pair<String, (Boolean) -> Unit>>("mark" to { disk.markFails = it }, "choices" to { disk.choicesFail = it }, "record" to { disk.isFull = it })
        for ((name, set) in steps) for (marked in listOf(false, true)) {
            if (marked) mark.writeText("") else mark.delete()
            // A mark that is there needs no writing.
            if (name == "mark" && marked) continue
            set(true)
            val ended = store.erases()
            set(false)
            store.seenIt()
            assertEquals(name, Finished(NotSaved), ended)
            assertEquals(name, StoreStage.sample, stage.record.readText())
            assertEquals(name, kept, choices.readText())
            assertEquals(name, marked, mark.exists())
            assertSame(name, before, store.opened())
        }
    }

    @Test
    fun anEraseThatIsNotConfirmedSaysSoAndCanBeTriedAgain() = runBlocking {
        val store = stage.store()
        store.opened()
        for ((epoch, set) in listOf<Pair<Long, (Boolean) -> Unit>>(1L to { disk.folderSyncFails = it }, 2L to { disk.throwsAfterRecord = it })) {
            set(true)
            assertEquals("$epoch", Finished(NotConfirmed), store.erases())
            set(false)
            assertEquals(epoch, onFile.epoch)
            assertTrue(onFile.isEmpty && mark.exists())
            assertEquals(stage.record.readText(), store.opened().text)
            store.seenIt()
        }
        assertEquals(Finished(Deleted), store.erases())
        assertEquals(3L, onFile.epoch)
    }

    @Test
    fun anErasedRecordThatCannotBeDrawnIsNotWritten() = runBlocking {
        val noLayoutOnceErased = """
            ;(() => {
              const screen = HealthEngine.screenJson;
              HealthEngine.screenJson = (record, ...rest) => {
                const answer = screen(record, ...rest);
                if (!record.includes('erasedAt')) return answer;
                return { ok: true, value: JSON.stringify({ ...JSON.parse(answer.value), layout: undefined }) };
              };
            })()
        """
        EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + noLayoutOnceErased, EnginePorts()).use { host ->
            val store = RecordStore(RecordFile(stage.folder, disk)) { host }
            val before = store.opened()
            assertEquals(Finished(NotSaved), store.erases())
            assertEquals(0, disk.recordsWritten)
            assertSame(before, store.opened())
            assertFalse(mark.exists())
        }
    }
}
