package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.record.SaveResult.NotConfirmed
import com.drstanfield.healthroadmap.record.SaveResult.NotSaved
import com.drstanfield.healthroadmap.record.SaveResult.Refused
import com.drstanfield.healthroadmap.record.SaveResult.Saved
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

private const val DAY = "2026-10-20"
private const val NEXT_DAY = "2026-10-21"

/** US-83 AC5. Saves to a record that opens. */
class RecordStoreTest {
    private val stage = StoreStage("RecordStoreTest").apply { record.writeText(StoreStage.sample) }
    private val disk = stage.disk

    @After
    fun leave() {
        stage.clear()
    }

    private fun weight(value: Double, day: String = DAY) = EngineEdit.Add("weight", value, day)

    @Test
    fun twoFastSavesBothLand() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        val results = listOf(weight(80.0), weight(81.0, NEXT_DAY)).map { async { store.save(it, seen) } }.map { it.await() }
        assertEquals(listOf(Saved, Saved), results)
        val text = stage.record.readText()
        assertEquals(listOf(80.0, 81.0), listOf(DAY, NEXT_DAY).map { valueOn(text, "weight", it) })
        assertEquals(text, store.opened().text)
        assertEquals(text, stage.store().opened().text)
    }

    @Test
    fun savesRunInTheOrderAskedEachOnTheRecordAsItThenStands() = runBlocking<Unit> {
        val store = stage.store()
        val seen = store.opened().seen
        val results = List(8) { async { store.save(weight(80.0 + it), seen) } }.map { it.await() }
        assertEquals(Saved, results.first())
        val text = stage.record.readText()
        assertEquals(80.0, valueOn(text, "weight", DAY))
        val id = rows(text, "weight").last().getValue("id").jsonPrimitive.content
        for (refused in results.drop(1)) (refused as Refused).run {
            assertEquals(id, existingId)
            assertTrue(words.isNotBlank())
        }
        assertEquals(1, disk.recordsWritten)
    }

    @Test
    fun aRecordErasedSinceTheSheetOpenedTakesNothing() = runBlocking {
        stage.record.writeText(changed(StoreStage.sample, "meta") { JsonObject(it.jsonObject + ("eraseEpoch" to JsonPrimitive(1))) })
        val store = stage.store()
        val now = store.opened().seen
        assertEquals(1L, now.epoch)
        val refused = store.save(weight(80.0), Seen(0, now.units, now.lpaUnit, now.choices)) as Refused
        assertEquals("Your record changed while this was open, so this was not saved. Close this and enter the value again.", refused.words)
        assertEquals(0, disk.recordsWritten)
        assertEquals(Saved, store.save(weight(80.0), now))
    }

    @Test
    fun aNumberLandsInTheUnitItsSheetShowed() = runBlocking {
        val store = stage.store()
        val metric = store.opened().seen
        assertEquals(Saved, store.chooseUnits("weight", "conventional"))
        val pounds = store.opened().seen
        assertEquals(Saved, store.save(weight(80.0), metric))
        assertEquals(Saved, store.chooseUnits("weight", null))
        assertEquals(Saved, store.save(weight(176.0, NEXT_DAY), pounds))
        val text = stage.record.readText()
        assertEquals(80.0, valueOn(text, "weight", DAY)!!, 1e-9)
        assertEquals(79.83, valueOn(text, "weight", NEXT_DAY)!!, 0.01)
    }

    @Test
    fun aNumberTypedBeforeTheRecordsUnitsChangedIsRefused() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        assertEquals(Saved, store.save(EngineEdit.Units("conventional"), seen))
        val text = stage.record.readText()
        assertTrue(store.save(weight(80.0), seen) is Refused)
        assertEquals(text, stage.record.readText())
    }

    @Test
    fun aTestsUnitsStayUntilTheRecordsUnitsAreSwitched() = runBlocking {
        val chosen = mapOf("weight" to "conventional")
        stage.store().run { opened(); assertEquals(Saved, chooseUnits("weight", "conventional")) }
        assertEquals(StoreStage.sample, stage.record.readText())
        val store = stage.store()
        assertEquals(chosen, store.opened().choices)
        assertEquals("lbs", store.opened().health.screen.myData.vitals.first { it.metric == "weight" }.unit)

        val switch = EngineEdit.Units("conventional")
        disk.isFull = true
        assertEquals(NotSaved(RecordResult.Reason.Full), store.save(switch, store.opened().seen))
        disk.isFull = false
        assertEquals(chosen, store.opened().choices)
        assertEquals(chosen, stage.store().opened().choices)

        assertEquals(Saved, store.save(switch, store.opened().seen))
        assertEquals(emptyMap<String, String>(), store.opened().choices)
        assertEquals(emptyMap<String, String>(), stage.store().opened().choices)
    }

    @Test
    fun anEditThatChangesNothingWritesNothing() = runBlocking {
        val store = stage.store()
        val before = store.opened()
        assertEquals(Saved, store.save(EngineEdit.Units("si"), before.seen))
        assertEquals(0, disk.recordsWritten)
        assertSame(before, store.opened())
    }

    @Test
    fun aSaveThatFailsLeavesTheOldRecordAndTheNextOneWorks() = runBlocking {
        val store = stage.store()
        val before = store.opened()
        disk.isFull = true
        assertEquals(NotSaved(RecordResult.Reason.Full), store.save(weight(80.0), before.seen))
        assertSame(before, store.opened())
        assertEquals(StoreStage.sample, stage.record.readText())
        disk.isFull = false
        assertEquals(Saved, store.save(weight(80.0), before.seen))
    }

    @Test
    fun aSaveThatIsNotConfirmedSaysSoAndShowsWhatWasWritten() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        disk.folderSyncFails = true
        assertEquals(NotConfirmed, store.save(weight(80.0), seen))
        assertEquals(stage.record.readText(), store.opened().text)
        assertEquals(80.0, valueOn(store.opened().text, "weight", DAY))
    }

    @Test
    fun savesWaitingWhenTheRecordClosesAreRefusedNotRun() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        disk.readFails = true
        val results = List(2) { async { store.save(weight(80.0), seen) } }.map { it.await() }
        disk.readFails = false
        val closed = store.settled() as StoreState.Closed
        assertEquals(StoreState.Why.DidNotLoad, closed.why)
        assertEquals(NotSaved(), results.first())
        assertEquals(closed.words, (results.last() as Refused).words)
        assertEquals(StoreStage.sample, stage.record.readText())
    }

    @Test
    fun anotherWritersSaveIsNeverLost() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        val other = stage.store().run { save(weight(75.0), opened().seen); opened().text }
        assertEquals(NotSaved(), store.save(weight(80.0, NEXT_DAY), seen))
        assertEquals(other, stage.record.readText())
        assertEquals(other, store.opened().text)
        assertEquals(Saved, store.save(weight(80.0, NEXT_DAY), seen))
        val text = stage.record.readText()
        assertEquals(listOf(75.0, 80.0), listOf(DAY, NEXT_DAY).map { valueOn(text, "weight", it) })
    }

    @Test
    fun aRecordThatCannotBeDrawnIsNotWritten() = runBlocking {
        val noLayoutOnceEdited = """
            ;(() => {
              const screen = HealthEngine.screenJson;
              HealthEngine.screenJson = (record, ...rest) => {
                const answer = screen(record, ...rest);
                if (!record.includes('$DAY')) return answer;
                return { ok: true, value: JSON.stringify({ ...JSON.parse(answer.value), layout: undefined }) };
              };
            })()
        """
        EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + noLayoutOnceEdited, EnginePorts()).use { host ->
            val store = RecordStore(RecordFile(stage.folder, disk)) { host }
            val before = store.opened()
            assertEquals(NotSaved(), store.save(weight(80.0), before.seen))
            assertEquals(0, disk.recordsWritten)
            assertSame(before, store.opened())
            assertEquals(Saved, store.save(weight(80.0, NEXT_DAY), before.seen))
        }
    }
}
