package com.drstanfield.healthroadmap.record

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.cloud.*
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.onboarding.PromptRules
import com.drstanfield.healthroadmap.upload.Upload
import com.drstanfield.healthroadmap.upload.UploadRunner
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.record.SaveResult.NotConfirmed
import com.drstanfield.healthroadmap.record.SaveResult.NotSaved
import com.drstanfield.healthroadmap.record.SaveResult.Refused
import com.drstanfield.healthroadmap.record.SaveResult.Saved
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    /** US-83 AC40 */
    @Test fun aLeftoverCannotCloseAnUnlinkedRecord() = runBlocking {
        for (name in listOf(".inbox.json.tmp", "inbox-unlinked")) {
            val leftover = java.io.File(stage.folder, name)
            assertTrue(leftover.mkdir())
            assertEquals(null, stage.store().opened().session)
            assertTrue(leftover.delete())
        }
    }

    private fun weight(value: Double, day: String = DAY) = EngineEdit.Add("weight", value, day)

    private val rules by lazy { PromptRules(Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))) }

    /** US-83 AC23 */
    @Test fun personalSavesAndTheClaimSurviveReopening() = runBlocking<Unit> {
        fun launchStore() = RecordStore(RecordFile(stage.folder, disk), null, null, null, promptRules = rules) { StoreStage.engine }
        val store = launchStore()
        val sample = rows(StoreStage.sample, "weight").first().getValue("value").jsonPrimitive.double
        suspend fun add(offset: Long) {
            val day = java.time.LocalDate.parse(DAY).plusDays(offset).toString()
            assertEquals(Saved, store.save(weight(sample, day), store.opened().seen))
        }
        store.opened()
        assertTrue(store.beginFirstRun())
        add(0)
        assertTrue(store.endFirstRun())
        assertEquals(0, store.prompts.value.saves)
        assertEquals(1, store.prompts.value.days.size)
        val seen = store.opened().seen
        assertEquals(Saved, store.save(EngineEdit.Units(if (seen.units == "si") "conventional" else "si"), seen))
        assertEquals(0, store.prompts.value.saves)
        uploadWithoutValues(store)
        assertEquals(0, store.prompts.value.saves)
        for (count in 1..3) {
            add(count.toLong())
            assertEquals(count, store.prompts.value.saves)
        }
        val before = store.prompts.value
        val reopened = launchStore()
        reopened.opened()
        assertEquals(before, reopened.prompts.value)
        val spent = before.copy(offered = true)
        assertTrue(reopened.claim(before, spent))
        assertFalse(reopened.claim(before, spent))
        assertFalse(reopened.firstRunUnderWay())
        val again = launchStore()
        again.opened()
        assertEquals(spent, again.prompts.value)
    }

    private suspend fun uploadWithoutValues(store: RecordStore) = withTimeout(60_000) {
        val files = ChatFiles(stage.folder).apply { agreeLabs() }
        val line = ChatLine(files, HardwareKey(), EducationPost(), ChatTable(appText("shared-chat.json")), { _, _ -> null })
        val runner = UploadRunner(this, store, store.opened().seen, UploadRunnerTest.Held(), line) { _, _, _ -> letterRead() }
        try {
            runner.pick()
            val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
            runner.save(shown)
            runner.state.first { it is Upload.Running && it.view.phase == "done" }
            assertTrue("## Plan" in store.opened().text)
        } finally {
            runner.close()
        }
    }

    /** US-83 AC23 */
    @Test fun aCloudChangeCountsForReviewOnly() = runBlocking<Unit> {
        val alias = "PromptCloud"
        val auth = SignInStage(alias)
        val remote = FakeDropbox()
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("first", StoreStage.sample.encodeToByteArray())
        val http = HttpSender { if (it.url.endsWith("/oauth2/token")) auth.send(it) else remote.send(it) }
        val box = Dropbox(RecordFile(auth.folder), http, alias)
        lateinit var host: EngineHost
        val store = RecordStore(box.file, box.providers, null, null, promptRules = rules) { ports ->
            EngineHost.open(instrumentation.targetContext.assets, ports).also { host = it }
        }
        try {
            assertEquals(Saved, store.create())
            assertTrue(store.prompts.value.days.isEmpty())
            assertTrue(box.signIn.returned(back(checkNotNull(store.beginSignIn(DROPBOX)), "code=made-up")))
            withTimeout(30_000) { store.syncStatus.first { it.status == "synced" } }
            assertTrue(rows(store.opened().text, "weight").isNotEmpty())
            assertEquals(0, store.prompts.value.saves)
            assertEquals(1, store.prompts.value.days.size)
        } finally {
            host.close()
            auth.leave()
        }
    }

    @Test
    fun twoFastSavesBothLand() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        // US-83 AC29
        val feedback = mutableListOf<SaveFeedback>()
        fun listen() = launch(start = CoroutineStart.UNDISPATCHED) { store.feedback.collect { feedback.add(it) } }
        val windows = listOf(listen(), listen())
        val results = listOf(weight(80.0), weight(81.0, NEXT_DAY)).map { async { store.save(it, seen) } }.map { it.await() }
        kotlinx.coroutines.yield()
        windows.forEach { it.cancel() }
        listen().cancel()
        assertEquals(listOf(SaveFeedback.Save, SaveFeedback.Save), feedback)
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
        val refused = store.save(weight(80.0), Seen(now.erase, 0, now.units, now.lpaUnit, now.choices)) as Refused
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
        assertEquals(Saved, store.chooseUnits("weight", "si"))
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

    /** The sample with a weight on `day`, as another writer would leave it. */
    private fun others(day: String, id: String) = changed(StoreStage.sample, "measurements") { rows ->
        val words = mapOf("id" to id, "metricType" to "weight", "recordedAt" to day, "createdAt" to "2026-10-20T09:00:00.000Z", "source" to "manual", "status" to "active")
        JsonArray(rows.jsonArray + JsonObject(words.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(75.0))))
    }

    @Test
    fun aSaveLandsOnWhatAnotherWriterWroteFirst() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        stage.record.writeText(others(DAY, "other"))
        assertEquals(Saved, store.save(weight(80.0, NEXT_DAY), seen))
        val text = stage.record.readText()
        assertEquals(listOf(75.0, 80.0), listOf(DAY, NEXT_DAY).map { valueOn(text, "weight", it) })
        assertEquals(text, store.opened().text)
    }

    @Test
    fun aSaveRefusedOnWhatAnotherWriterWroteLeavesThatRecordOpen() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        stage.record.writeText(others(DAY, "other"))
        assertEquals("other", (store.save(weight(80.0), seen) as Refused).existingId)
        assertEquals(others(DAY, "other"), store.opened().text)
        assertEquals(0, disk.recordsWritten)
    }

    @Test
    fun aFileThatChangesAgainIsNotSavedOver() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        var writes = 0
        disk.otherWriter = { stage.record.writeText(others(DAY, "other-${++writes}")) }
        assertEquals(NotSaved(), store.save(weight(80.0, NEXT_DAY), seen))
        disk.otherWriter = {}
        assertEquals(2, writes)
        assertEquals(others(DAY, "other-2"), stage.record.readText())
        assertEquals(stage.record.readText(), store.opened().text)
        assertEquals(Saved, store.save(weight(80.0, NEXT_DAY), seen))
    }

    @Test
    fun aThrowBeforeTheWriteIsNotSavedAndTheNextSaveWorks() = runBlocking {
        val store = stage.store()
        val before = store.opened()
        assertEquals(NotSaved(), withTimeout(20_000) { store.save(weight(Double.NaN), before.seen) })
        assertSame(before, store.opened())
        assertEquals(Saved, store.save(weight(80.0), before.seen))
    }

    @Test
    fun aThrowAfterTheWriteShowsWhatWasWrittenAndTheNextSaveWorks() = runBlocking {
        val store = stage.store()
        val seen = store.opened().seen
        disk.throwsAfterRecord = true
        assertEquals(NotSaved(), withTimeout(20_000) { store.save(weight(80.0), seen) })
        disk.throwsAfterRecord = false
        assertEquals(80.0, valueOn(stage.record.readText(), "weight", DAY))
        assertEquals(stage.record.readText(), store.opened().text)
        assertEquals(Saved, store.save(weight(81.0, NEXT_DAY), seen))
    }

    @Test
    fun aSheetFromAnotherEraseAtTheSameEpochSavesNothing() = runBlocking {
        val store = stage.store()
        val now = store.opened().seen
        assertEquals("[0,null]", now.erase)
        val refused = store.save(weight(80.0), Seen("[0,\"2026-10-01T00:00:00.000Z\"]", now.epoch, now.units, now.lpaUnit, now.choices)) as Refused
        assertEquals("Your record changed while this was open, so this was not saved. Close this and enter the value again.", refused.words)
        assertEquals(0, disk.recordsWritten)
    }

    @Test
    fun aMeasuresPageIsInTheUnitsChosen() = runBlocking {
        val store = stage.store()
        store.opened()
        assertEquals(Saved, store.chooseUnits("weight", "conventional"))
        val record = store.opened()
        val read = checkNotNull(store.reader(record).measure(record.health.screen.myData.vitals.first { it.metric == "weight" }))
        assertEquals("lbs", read.history.unit)
    }

    @Test
    fun aChoiceOfUnitsThatCannotBeKeptIsNotShown() = runBlocking {
        val store = stage.store()
        val before = store.opened()
        disk.choicesFail = true
        assertEquals(NotSaved(), store.chooseUnits("weight", "conventional"))
        assertSame(before, store.opened())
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
