package com.drstanfield.healthroadmap.engineupdates

import androidx.test.core.app.ActivityScenario
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.chat.ChatReply
import com.drstanfield.healthroadmap.chat.Question
import com.drstanfield.healthroadmap.chat.StoredChats
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.FakeDropbox
import com.drstanfield.healthroadmap.cloud.GRANT
import com.drstanfield.healthroadmap.cloud.SavedTokens
import com.drstanfield.healthroadmap.record.Original
import com.drstanfield.healthroadmap.record.Kept
import com.drstanfield.healthroadmap.record.EraseWatch
import com.drstanfield.healthroadmap.record.EraseLook
import com.drstanfield.healthroadmap.record.look
import com.drstanfield.healthroadmap.record.counted
import kotlinx.serialization.json.JsonObject
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import com.drstanfield.healthroadmap.cloud.back
import com.drstanfield.healthroadmap.cloud.said
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.InboxReader
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.packagedWords
import com.drstanfield.healthroadmap.engine.testText
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.draw
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.Disk
import com.drstanfield.healthroadmap.record.PhoneDisk
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoppedSave
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.SyncFile
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.startStopped
import com.google.crypto.tink.subtle.Ed25519Sign
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.Base64
import java.util.concurrent.TimeUnit.SECONDS
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC12, US-25 AC18. A process stop, not a power cut. */
class StoppedTrialTest {
    private val context = instrumentation.targetContext
    private val place = StoppedSave(context)
    private val asset = Json.decodeFromString<Bundled>(appText("health-engine.json"))
    private val facts = asset.copy(version = 0)
    private val version = asset.version
    private val keys = Ed25519Sign.KeyPair.newKeyPair()
    private val pins = mapOf("test" to Base64.getEncoder().encodeToString(keys.publicKey))
    private val template = Json.parseToJsonElement(testText("engine-update-cases.json")).jsonObject
        .getValue("vectors").jsonArray.first().jsonObject.getValue("bytes").jsonPrimitive.content
    private val store = EngineStore(place.engines)
    private val sample = appText("sample-record.json")

    @After fun leave() = place.reset()

    private fun stage(extra: String = "") {
        place.reset()
        assertEquals(RecordResult.Saved, RecordFile(place.folder).create(sample))
        place.publicKey.writeText(pins.getValue("test"))
        val bundle = (appText("health-engine.js") + extra).encodeToByteArray()
        val manifest = Json.decodeFromString<EngineManifest>(template).copy(
            bridge = facts.bridge, schemaVersion = facts.schemaVersion, version = version, minVersion = 0,
            size = bundle.size, sha256 = digest(bundle),
        )
        val bytes = Json.encodeToString(manifest).encodeToByteArray()
        val signed = "health-roadmap-engine-manifest/v1\n".encodeToByteArray() + bytes
        val signature = Base64.getEncoder().encode(Ed25519Sign(keys.privateKey).sign(signed))
        store.locked(0) { stage(manifest, bytes, signature, bundle, 0) }
    }

    @Test fun stopBeforeEachStepAndLaunchAgain() {
        val phases = mutableListOf<Int>()
        do {
            assertTrue("trial never finished", phases.size < 32)
            stage()
            assertTrue(context.startStopped(phases.size, StoppedSave.TRIAL).await(60, SECONDS))
            assertTrue((RecordFile(place.folder).read() as? RecordResult.Record)?.text == sample)
            store.locked(0) {
                assertEquals(version, ledger.marks.high)
                assertTrue(ledger.bad.isEmpty())
                val before = ledger
                val proven = version in before.proven
                val trying = before.trial == Trial.Trying(version)
                phases += if (proven) 2 else if (trying) 1 else 0
                assertEquals(if (proven) version else null, decide(Event.Background))
                assertEquals(before, ledger)
                if (trying) {
                    assertNull(decide(Event.Foreground))
                    assertTrue(version in ledger.bad)
                    assertNull(decide(Event.Foreground))
                    assertFalse(place.engines.resolve("$version.js").exists())
                } else {
                    assertEquals(version, decide(Event.Foreground))
                    assertEquals(if (proven) Trial.None else Trial.Trying(version), ledger.trial)
                }
            }
        } while (!place.finished.exists())
        assertEquals(phases.sorted(), phases)
        assertEquals(listOf(0, 1, 2), phases.distinct())
        assertTrue(phases.count { it == 1 } >= 10)
    }

    @Test fun readOnceAndRetryAConfirmationThatCouldNotBeWritten() = runBlocking {
        stage()
        val file = place.engines.resolve("$version.js")
        var step = 0
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins) {
            if (++step == 2) file.writeText("changed")
        }
        val result = checkNotNull(boot.downloaded(EnginePorts()) { Unit }).first
        result.host.use {
            assertEquals(version.toString(), it.version)
            val blocked = place.engines.resolve("ledger.tmp")
            assertTrue(blocked.mkdir())
            result.drawn()
            assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
            assertTrue(blocked.delete())
            result.drawn()
            assertEquals(setOf(version), store.locked(0) { ledger.proven })
        }
        assertNull(boot.downloaded(EnginePorts()) { Unit })
        assertTrue(store.locked(0) { version in ledger.bad })
    }

    @Test fun refusedDownloadStillOpensTheSameRecord() = runBlocking {
        stage()
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        place.engines.resolve("$version.manifest.sig").writeText("")
        val record = RecordStore(RecordFile(place.folder), null, null, { boot }) { EngineHost.open(context.assets, it) }
        withTimeout(30000) { record.state.first { it is StoreState.Ready || it is StoreState.Closed } }
        assertTrue(record.open?.text == sample)
        assertTrue(store.locked(0) { version in ledger.bad })
    }

    @Test fun aBackgroundStartRunsOnlyAProvenVersion() = runBlocking {
        stage()
        val background = EngineBoot(context, Event.Background, store, facts, pins)
        assertNull(background.downloaded(EnginePorts()) { Unit })
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val trial = checkNotNull(boot.downloaded(EnginePorts()) { Unit }).first
        trial.drawn()
        trial.host.discard()
        val kept = checkNotNull(background.downloaded(EnginePorts()) { Unit }).first
        assertEquals(version.toString(), kept.host.version)
        kept.host.discard()
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
    }

    @Test fun aMissingStoreDoorFailsBeforeLiveAccess() = runBlocking {
        stage("\nHealthEngine.cloudStepJson = undefined;")
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        var opened = 0
        assertNull(boot.downloaded(EnginePorts()) { opened++ })
        assertEquals(0, opened)
        assertEquals(setOf(version), store.locked(0) { ledger.bad })
    }

    private val brokenScreen = """
            const screen = HealthEngine.screenJson
            HealthEngine.screenJson = (record, ...args) => {
              if (JSON.parse(record).measurements.length) throw Error()
              return screen(record, ...args)
            }
            void 0
        """.trimIndent().let { "\n;$it" }

    @Test fun aBrokenRealDrawFallsBackBeforeOpeningTheStore() = runBlocking {
        stage(brokenScreen)
        assertTrue(launch().open?.text == sample)
        assertEquals(setOf(version), store.locked(0) { ledger.bad })
    }

    private suspend fun launch(file: RecordFile = RecordFile(place.folder)): RecordStore {
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val record = RecordStore(file, null, null, { boot }) { EngineHost.open(context.assets, it) }
        withTimeout(30000) { record.state.first { it != StoreState.Opening } }
        return record
    }

    private fun candidate() = store.locked(0) {
        assertEquals(Trial.None, ledger.trial)
        assertTrue(ledger.proven.isEmpty())
        assertTrue(ledger.bad.isEmpty())
        assertEquals(version, decide(Event.Foreground))
    }

    @Test fun deathAfterOpeningBeforeTheFrame() {
        stage()
        assertTrue(context.startStopped(StoppedSave.BEFORE_FRAME, StoppedSave.TRIAL).await(60, SECONDS))
        assertTrue(place.finished.exists())
        store.locked(0) {
            assertEquals(Trial.Trying(version), ledger.trial)
            assertNull(decide(Event.Foreground))
            assertEquals(setOf(version), ledger.bad)
        }
    }

    @Test fun aTrialCanSaveButOnlyDrawingTheCurrentScreenConfirms() = runBlocking {
        stage()
        val file = RecordFile(place.folder)
        val record = launch(file)
        val before = checkNotNull(record.open)
        val units = if (before.seen.units == "si") "conventional" else "si"
        assertEquals(SaveResult.Saved, record.save(EngineEdit.Units(units), before.seen))
        val after = checkNotNull(record.open)
        assertTrue(after.text != before.text && (file.read() as? RecordResult.Record)?.text == after.text)
        record.frameDrawn(before.health)
        record.firstRunUnderWay()
        assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
        ActivityScenario.launch<MainActivity>(sampleIntent).use {
            it.draw(HealthState.Shown(after.health), store = record)
            withTimeout(30000) {
                while (store.locked(0) { version !in ledger.proven }) delay(50)
            }
        }
    }

    @Test fun aReminderStoreSwapsOnlyWhenQuietAndCanReturnToTheBundle() = runBlocking {
        for (extra in listOf("", brokenScreen)) {
            stage(extra)
            val background = EngineBoot(context, Event.Background, store, facts, pins)
            val loop = UpdateLoop { error("no network") }
            var opens = 0
            val record = RecordStore(RecordFile(place.folder), null, null, { background }, loop) {
                opens++
                EngineHost.open(context.assets, it)
            }
            withTimeout(30000) { record.state.first { it is StoreState.Ready } }
            val before = checkNotNull(record.open)
            val client = record.uploads
            val contextForChat = client::chatContext
            val boot = background.foreground()
            assertNotNull(boot.newer(0))
            loop.send(Update.Action.Check)
            loop.send(Update.Action.Found)
            record.swap(boot, loop, Job()) { false }
            assertSame(before, record.open)
            assertEquals(Update.Pending, loop.state.value)
            assertEquals(Trial.None, store.locked(0) { ledger.trial })
            val file = RecordFile(place.folder)
            assertTrue(file.keep(SyncFile.PENDING, "unreadable"))
            record.swap(boot, loop, Job()) { true }
            assertSame(before, record.open)
            assertEquals(Update.Pending, loop.state.value)
            assertTrue(file.drop(SyncFile.PENDING))
            record.swap(boot, loop, Job()) { true }
            assertSame(client, record.uploads)
            assertNotNull(client.uploadRules())
            assertNotNull(contextForChat(sample, Instant.now()))
            assertNotNull(client.reminders(sample, Instant.now()).valueOrNull())
            assertEquals(Update.Idle, loop.state.value)
            val after = checkNotNull(record.open)
            assertTrue(after.text == sample)
            if (extra.isEmpty()) {
                assertEquals(1, opens)
                assertNotSame(before, after)
                assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
                record.frameDrawn(after.health)
                record.firstRunUnderWay()
                assertEquals(setOf(version), store.locked(0) { ledger.proven })
            } else {
                assertEquals(2, opens)
                assertSame(before, after)
                assertEquals(setOf(version), store.locked(0) { ledger.bad })
            }
            record.resume()
            assertNotSame(after, record.open)
        }
    }

    @Test fun changedDiskDefersBeforeCheckingForAnotherTrialUS83AC12() = runBlocking {
        stage()
        val background = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val file = RecordFile(place.folder)
        val record = RecordStore(file, null, null, { background }, loop) { EngineHost.open(context.assets, it) }
        withTimeout(60000) { record.state.first { it is StoreState.Ready } }
        val boot = background.foreground()
        loop.send(Update.Action.Check)
        loop.send(Update.Action.Found)
        record.swap(boot, loop, Job()) {
            assertEquals(RecordResult.Saved, file.replace(sample + " ", sample))
            true
        }
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        assertNotNull(boot.newer(0))
        assertFalse(record.newer(boot))
    }

    @Test fun anEngineThatCouldNotOpenIsNotTriedAgainUntilTheNextLaunch() = runBlocking {
        stage()
        var full = false
        val step = { if (full) throw IOException() }
        val background = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = RecordStore(RecordFile(place.folder), null, null, { background }, loop) { EngineHost.open(context.assets, it) }
        withTimeout(60000) {
            record.state.first { it is StoreState.Ready }
            val boot = EngineBoot(context, Event.Foreground, store, facts, pins, step)
            assertTrue(record.newer(boot))
            full = true
            loop.send(Update.Action.Check)
            loop.send(Update.Action.Found)
            record.swap(boot, loop, Job()) { true }
            assertEquals(Update.Idle, loop.state.value)
            assertTrue(record.open?.text == sample)
            full = false
            assertNotNull(boot.newer(0))
            assertFalse(record.newer(boot))
        }
    }

    @Test fun failedFallbackReopensOnResumeWithTheSameClient() = runBlocking<Unit> {
        stage(brokenScreen)
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        var opens = 0
        val record = RecordStore(RecordFile(place.folder), null, null, { boot }, loop) {
            if (++opens == 2) throw IOException()
            EngineHost.open(context.assets, it)
        }
        withTimeout(60000) {
            record.state.first { it is StoreState.Ready }
            val client = record.uploads
            loop.send(Update.Action.Pull)
            loop.send(Update.Action.Found)
            record.swap(boot.foreground(), loop, Job()) { true }
            assertEquals(StoreState.Why.DidNotLoad, (record.state.value as StoreState.Closed).why)
            record.resume()
            assertTrue(record.open?.text == sample)
            assertSame(client, record.uploads)
            assertNotNull(client.uploadRules())
        }
    }

    /** US-83 AC57 */
    @Test fun aSwapBringsTheNewEnginesLabels() = runBlocking {
        stage("\nHealthEngine = Object.assign({}, HealthEngine, {phoneWordsJson: () => ({ok:true, value:JSON.stringify({common:{units:'Measures'}})})}); void 0")
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = RecordStore(RecordFile(place.folder), null, null, null, { boot }, loop, packagedWords = context.assets::packagedWords) {
            EngineHost.open(context.assets, it)
        }
        withTimeout(60000) {
            record.state.first { it is StoreState.Ready }
            assertEquals("Units", record.words?.phoneWord("common.units"))
            loop.send(Update.Action.Pull)
            loop.send(Update.Action.Found)
            record.swap(boot.foreground(), loop, Job()) { true }
            assertEquals("Measures", record.words?.phoneWord("common.units"))
        }
    }

    /** US-83 AC44 */
    private suspend fun swapWaitsForInbox(record: RecordStore, boot: EngineBoot, loop: UpdateLoop) {
        val before = checkNotNull(record.open)
        val inbox = checkNotNull(record.inbox)
        val owner = Any()
        assertTrue(inbox.claim(owner))
        record.swap(boot.foreground(), loop, Job()) { true }
        assertSame(before, record.open)
        assertTrue(loop.state.value is Update.Requested)
        inbox.release(owner)
    }

    @Test fun connectionAndEraseFollowTheSwapAndTheSameVersionStaysPut() = runBlocking<Unit> {
        stage()
        val file = RecordFile(place.folder)
        val remote = FakeDropbox()
        val box = Dropbox(file, HttpSender {
            if (it.url.endsWith("/oauth2/token")) said(200, GRANT) else remote.send(it)
        }, "StoppedSave")
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = RecordStore(file, box.providers, null, null, { boot }, loop,
            inboxEnabled = true, inboxReader = { InboxReader { _, _, _, _ -> error("read") } },
        ) { EngineHost.open(context.assets, it) }
        withTimeout(60000) {
            record.state.first { it is StoreState.Ready }
            val book = StoredChats(record)
            val before = checkNotNull(record.open)
            loop.send(Update.Action.Pull)
            loop.send(Update.Action.Found)
            swapWaitsForInbox(record, boot, loop)
            record.swap(boot.foreground(), loop, Job()) { true }
            val swapped = checkNotNull(record.open)
            assertNotSame(before, swapped)
            record.frameDrawn(swapped.health)
            assertFalse(record.firstRunUnderWay())
            assertEquals(setOf(version), store.locked(0) { ledger.proven })

            // US-83 AC42. Off without a connection calls the replacement port's remove and load.
            file.inbox.save("[]")
            assertNotNull(record.uploads.inboxRun("""{"kind":"off"}"""))
            assertEquals(null, file.inbox.load())
            val address = checkNotNull(record.beginSignIn(box.signIn.provider))
            assertTrue(box.signIn.returned(back(address, "code=made-up")))
            record.syncStatus.first { it.status == "synced" }
            val linked = checkNotNull(record.open)
            assertNotNull(linked.session)
            loop.send(Update.Action.Pull)
            loop.send(Update.Action.Found)
            record.swap(boot.foreground(), loop, Job()) { true }
            assertTrue(loop.state.value is Update.Requested)
            assertSame(linked, record.open)

            val generation = record.eraser.generation.value
            assertTrue(book.record(generation, Question("question"), ChatReply.Done("answer", false, null), ""))
            val erased = checkNotNull(record.uploads.erase(checkNotNull(remote.record), Instant.now()).valueOrNull())
            synchronized(remote) {
                remote.files["/health-roadmap.json"] = FakeDropbox.Kept("later", erased.record.encodeToByteArray())
            }
            record.syncNow()
            record.state.first { it is StoreState.Ready && it.record.seen.epoch > linked.seen.epoch }
            assertTrue(record.eraser.generation.value > generation)
            assertTrue(checkNotNull(book.list(record.eraser.generation.value)).isEmpty())
            assertTrue(file.chatOnDisk() is RecordResult.Record)
        }
    }

    private fun linked(extra: String = ""): RecordFile {
        stage(extra)
        place.cloud.writeText(sample)
        val file = RecordFile(place.folder)
        val box = Dropbox(file, place.remote(), "StoppedSave")
        assertEquals(Kept.YES, box.files.connect("dropbox", "made-up", false) {
            box.tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
        })
        return file
    }

    private suspend fun linkedLaunch(
        file: RecordFile, boot: EngineBoot, loop: UpdateLoop, box: Dropbox = Dropbox(file, place.remote(), "StoppedSave"),
    ): RecordStore {
        val record = RecordStore(file, box, null, { boot }, loop) { EngineHost.open(context.assets, it) }
        withTimeout(60000) { record.syncStatus.first { it.status == "synced" } }
        assertNotNull(record.open?.session)
        return record
    }

    @Test fun onlyAQuietSyncedSessionRestartsOnce() = runBlocking<Unit> {
        val file = linked()
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val box = Dropbox(file, place.remote(), "StoppedSave")
        val record = linkedLaunch(file, boot, loop, box)
        val session = checkNotNull(record.open).session
        var requests = 0
        suspend fun ask(expected: Int = 0, quiet: Boolean = true, job: Job = Job()) {
            loop.send(Update.Action.Check)
            loop.send(Update.Action.Found)
            val frame = launch {
                val cover = loop.state.first { it is Update.Restarting } as Update.Restarting
                cover.drawn.complete(Unit)
            }
            try {
                withTimeout(30000) { record.swap(boot.foreground(), loop, job, { requests++ }) { quiet } }
            } finally {
                frame.cancel()
            }
            assertEquals(expected, requests)
            assertEquals(session, record.open?.session)
            assertNotNull(record.uploads.uploadRules())
        }
        ask(quiet = false)
        ask(job = Job().apply { cancel() })
        val preview: () -> Original = { Original.Loading }
        record.previews.add(preview)
        ask()
        record.previews.remove(preview)
        assertNotNull(box.signIn.begin(1L))
        assertTrue(file.drop(SyncFile.ATTEMPT))
        ask()
        assertTrue(box.signIn.leave())
        for (marker in listOf(SyncFile.PENDING, SyncFile.ATTEMPT, SyncFile.FIRST_CONNECT)) {
            assertTrue(file.keep(marker, "1"))
            ask()
            assertTrue(file.drop(marker))
        }
        for (name in listOf("sync-pending", "chat-erase")) {
            val unreadable = File(place.folder, name)
            assertTrue(unreadable.mkdir())
            ask()
            assertTrue(unreadable.delete())
        }
        assertTrue(file.beginFirstRun())
        ask()
        assertTrue(file.endFirstRun())
        val count = checkNotNull(file.counted())
        assertTrue(file.look(EraseLook.Begin))
        ask()
        for (other in listOf(count.copy(epoch = count.epoch + 1), count.copy(identity = count.identity + "!"))) {
            assertTrue(file.look(EraseLook.Shown(other)))
            ask()
        }
        assertTrue(file.look(EraseLook.Shown(count)))
        assertEquals(0L, file.restarted())
        ask(1)
        assertEquals(version, file.restarted())
        assertEquals(Update.Idle, loop.state.value)
        ask(1)
    }

    @Test fun anUnconfirmedRestartMarkLeavesTheSessionOpen() = runBlocking<Unit> {
        linked()
        val file = RecordFile(place.folder, object : Disk by PhoneDisk {
            override fun openFolder(folder: File) = if (File(place.folder, "engine-restart").exists()) {
                throw IOException()
            } else PhoneDisk.openFolder(folder)
        })
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = linkedLaunch(file, boot, loop)
        loop.send(Update.Action.Check)
        loop.send(Update.Action.Found)
        var requests = 0
        withTimeout(30000) {
            launch { (loop.state.first { it is Update.Restarting } as Update.Restarting).drawn.complete(Unit) }
            record.swap(boot.foreground(), loop, Job(), { requests++ }) { true }
        }
        assertEquals(version, file.restarted())
        assertFalse(record.newer(boot.foreground()))
        assertEquals(0, requests)
        assertEquals(Update.Idle, loop.state.value)
        assertNotNull(record.open?.session)
        assertNotNull(record.uploads.uploadRules())
    }

    @Test fun aReminderLaunchReadsTheRestartMarkBeforePolling() = runBlocking<Unit> {
        val file = linked()
        assertTrue(file.markRestart(version))
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val record = linkedLaunch(file, boot, UpdateLoop { error("no network") })
        assertEquals(version, boot.foreground().newer(0))
        assertFalse(record.newer(boot.foreground()))
    }

    @Test fun aChangeDuringTheCoverStopsThatRestartAndLeavesTheVersionFree() = runBlocking<Unit> {
        val file = linked()
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = linkedLaunch(file, boot, loop)
        val count = checkNotNull(file.counted())
        var requests = 0
        var quiet = true
        suspend fun ask(during: () -> Unit) = withTimeout(30000) {
            loop.send(Update.Action.Check)
            loop.send(Update.Action.Found)
            launch {
                val cover = loop.state.first { it is Update.Restarting } as Update.Restarting
                during()
                cover.drawn.complete(Unit)
            }
            record.swap(boot.foreground(), loop, Job(), { requests++ }) { quiet }
            assertEquals(Update.Idle, loop.state.value)
        }
        val changes = listOf<Pair<() -> Unit, () -> Unit>>(
            { assertTrue(file.keep(SyncFile.PENDING, "1")) } to { assertTrue(file.drop(SyncFile.PENDING)) },
            { assertTrue(file.keep(SyncFile.ATTEMPT, "1")) } to { assertTrue(file.drop(SyncFile.ATTEMPT)) },
            { assertTrue(file.look(EraseLook.Shown(count.copy(epoch = count.epoch + 1)))) } to { assertTrue(file.look(EraseLook.Shown(count))) },
            { quiet = false } to { quiet = true },
        )
        for ((change, undo) in changes) {
            ask(change)
            assertEquals(0, requests)
            assertEquals(0L, file.restarted())
            assertNotNull(record.open?.session)
            undo()
        }
        ask { }
        assertEquals(1, requests)
        assertEquals(version, file.restarted())
    }

    @Test fun aTouchAfterTheMarkLeavesTheVersionFree() = runBlocking<Unit> {
        val file = linked()
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = linkedLaunch(file, boot, loop)
        loop.send(Update.Action.Check)
        loop.send(Update.Action.Found)
        var requests = 0
        withTimeout(30000) {
            launch { (loop.state.first { it is Update.Restarting } as Update.Restarting).drawn.complete(Unit) }
            record.swap(boot.foreground(), loop, Job(), { requests++ }) { file.restarted() == 0L }
        }
        assertEquals(0, requests)
        assertEquals(version, file.restarted())
        assertEquals(Update.Idle, loop.state.value)
        assertTrue(record.newer(boot.foreground()))
    }

    @Test fun aStopWhileCoveredTakesTheCoverAway() = runBlocking<Unit> {
        val file = linked()
        val boot = EngineBoot(context, Event.Background, store, facts, pins)
        val loop = UpdateLoop { error("no network") }
        val record = linkedLaunch(file, boot, loop)
        loop.send(Update.Action.Check)
        loop.send(Update.Action.Found)
        var requests = 0
        val swap = launch { record.swap(boot.foreground(), loop, Job(), { requests++ }) { true } }
        withTimeout(30000) { loop.state.first { it is Update.Restarting } }
        swap.cancelAndJoin()
        assertEquals(Update.Idle, loop.state.value)
        assertEquals(0, requests)
        assertEquals(0L, file.restarted())
    }

    @Test fun stoppedRestartOpensTheTrialOrReturnsToTheBundle() = runBlocking<Unit> {
        for (extra in listOf("", "\nHealthEngine.cloudStepJson = undefined;")) {
            val file = linked(extra)
            fun text(key: SyncFile) = (file.read(key) as RecordResult.Record).text
            val provider = text(SyncFile.PROVIDER)
            val account = text(SyncFile.ACCOUNT)
            assertTrue(context.startStopped(0, StoppedSave.RESTART).await(60, SECONDS))
            assertEquals("restart", place.finished.readText())
            assertEquals(version, file.restarted())
            val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
            val loop = UpdateLoop { error("no network") }
            val remote = place.remote()
            val record = linkedLaunch(file, boot, loop, Dropbox(file, remote, "StoppedSave"))
            // Each open stamps the phone's own copy again. Nothing else may differ, and the cloud stays as it was.
            fun unstamped(text: String) = Json.parseToJsonElement(text).jsonObject.let { whole ->
                JsonObject(whole + ("meta" to JsonObject(whole.getValue("meta").jsonObject - "lamport" - "updatedAt")))
            }
            assertEquals(unstamped(place.phone.readText()), unstamped((file.read() as RecordResult.Record).text))
            assertEquals(place.cloud.readText(), remote.record)
            assertTrue(provider == text(SyncFile.PROVIDER) && account == text(SyncFile.ACCOUNT))
            assertTrue(place.count.readText() == text(SyncFile.COUNTED))
            assertEquals(RecordResult.Absent, file.read(SyncFile.PENDING))
            assertFalse(record.newer(boot))
            val health = checkNotNull(record.open).health
            if (extra.isEmpty()) {
                assertTrue(record.awaitingFrame(health))
                assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
                record.frameDrawn(health)
                assertFalse(record.firstRunUnderWay())
                assertEquals(setOf(version), store.locked(0) { ledger.proven })
            } else {
                assertFalse(record.awaitingFrame(health))
                assertEquals(setOf(version), store.locked(0) { ledger.bad })
                assertNotNull(record.uploads.uploadRules())
            }
        }
    }

    @Test fun aLinkedLaunchTriesAStagedEngineWithoutARestartMark() = runBlocking<Unit> {
        val file = linked()
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val record = linkedLaunch(file, boot, UpdateLoop { error("no network") })
        assertTrue(record.awaitingFrame(checkNotNull(record.open).health))
        assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
        assertEquals(0L, file.restarted())
    }

    @Test fun aStopAfterMirroringAnEraseLeavesCleanupForLaunch() = runBlocking<Unit> {
        val file = linked()
        assertTrue(context.startStopped(1, StoppedSave.RESTART).await(60, SECONDS))
        assertEquals("mirrored", place.finished.readText())
        val before = checkNotNull(file.counted())
        assertFalse(file.firstRunUnderWay())
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val record = linkedLaunch(file, boot, UpdateLoop { error("no network") })
        val seen = checkNotNull(record.open).seen
        assertTrue(seen.epoch > before.epoch)
        assertTrue(EraseWatch.Counted(seen.epoch, seen.erase) == file.counted())
        assertTrue(record.eraseCount > 0)
        assertTrue(file.firstRunUnderWay())
        assertEquals("{}", file.unitChoices())
    }

    @Test fun openingQuestionsLeaveTheCandidateForAnotherLaunch() = runBlocking {
        stage()
        val file = RecordFile(place.folder)
        assertTrue(file.beginFirstRun())
        val record = launch(file)
        record.frameDrawn(checkNotNull(record.open).health)
        assertTrue(record.firstRunUnderWay())
        candidate()
        assertTrue(launch(file).firstRunUnderWay())
        candidate()
    }

    @Test fun onlyTheNextOpeningWritesTheMoveAfterTheFrame() = runBlocking {
        stage("""
            ;const originalScreen = HealthEngine.screenJson
            HealthEngine.screenJson = (record, ...args) => {
              const result = originalScreen(record, ...args)
              if (!result.ok) return result
              const answer = JSON.parse(result.value)
              return { ...result, value: JSON.stringify({ ...answer, movedRecord: record + " " }) }
            }
            void 0
        """)
        val file = RecordFile(place.folder)
        val record = launch(file)
        val health = checkNotNull(record.open).health
        assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
        assertTrue(health.screen.movedRecord == sample + " ")
        assertTrue((file.read() as? RecordResult.Record)?.text == sample)
        record.frameDrawn(health)
        record.firstRunUnderWay()
        assertEquals(setOf(version), store.locked(0) { ledger.proven })
        assertTrue((file.read() as? RecordResult.Record)?.text == sample)
        assertTrue(launch(file).open?.text == sample + " ")
        assertTrue((file.read() as? RecordResult.Record)?.text == sample + " ")
    }

    @Test fun welcomeLeavesTheCandidateForAnotherLaunch() = runBlocking {
        stage()
        val file = RecordFile(place.folder)
        assertTrue(file.remove())
        val record = launch(file)
        assertEquals(StoreState.NoRecord, record.state.value)
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        record.create()
        val health = checkNotNull(record.open).health
        assertTrue(health.screen.plan.planError == true)
        record.frameDrawn(health)
        record.firstRunUnderWay()
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        assertTrue(store.locked(0) { ledger.proven.isEmpty() && ledger.bad.isEmpty() })
        val next = launch(file)
        assertEquals(Trial.Trying(version), store.locked(0) { ledger.trial })
        next.frameDrawn(checkNotNull(next.open).health)
        next.firstRunUnderWay()
        assertEquals(setOf(version), store.locked(0) { ledger.proven })
    }

    @Test fun neitherEngineCanOpenTheRecord() = runBlocking {
        for (text in listOf("[]", changed(sample, "schemaVersion") { JsonPrimitive(99) })) {
            stage()
            val file = RecordFile(place.folder)
            assertEquals(RecordResult.Saved, file.replace(text, sample))
            assertTrue(launch(file).state.value is StoreState.Closed)
            assertTrue((file.read() as? RecordResult.Record)?.text == text)
            candidate()
        }
    }

    @Test fun aReadFailureAfterSelectionEndsTheTrial() = runBlocking {
        stage()
        val disk = object : Disk by PhoneDisk {
            var reads = 0
            override fun read(file: File): ByteArray? {
                if (file.name == "health-roadmap.json" && ++reads > 1) throw IOException()
                return PhoneDisk.read(file)
            }
        }
        assertTrue(launch(RecordFile(place.folder, disk)).state.value is StoreState.Closed)
        candidate()
    }

    @Test fun aProvenEngineSurvivesARecordFailure() = runBlocking {
        stage(brokenScreen)
        store.locked(0) {
            decide(Event.Foreground)
            decide(Event.Confirm(version))
        }
        assertTrue(launch().open?.text == sample)
        store.locked(0) {
            assertTrue(ledger.bad.isEmpty())
            assertEquals(version, decide(Event.Background))
        }
    }

    @Test fun storageFailureNeverCountsAsARefusal() = runBlocking {
        stage()
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        assertNull(boot.downloaded<Unit>(EnginePorts(), { true }) { throw IOException() })
        candidate()
    }

    @Test fun unreadableWaitsButAFailedOpenWithBundledSuccessDoesNot() = runBlocking {
        stage()
        val boot = EngineBoot(context, Event.Foreground, store, facts, pins)
        val file = place.engines.resolve("$version.js")
        val held = place.engines.resolve("held")
        assertTrue(file.renameTo(held))
        assertNull(boot.downloaded(EnginePorts()) { Unit })
        assertEquals(Trial.None, store.locked(0) { ledger.trial })
        assertTrue(held.renameTo(file))
        var opens = 0
        repeat(2) { assertNull(boot.downloaded<Unit>(EnginePorts(), { true }) { opens++; error("open") }) }
        assertEquals(1, opens)
        assertEquals(setOf(version), store.locked(0) { ledger.bad })
    }
}
