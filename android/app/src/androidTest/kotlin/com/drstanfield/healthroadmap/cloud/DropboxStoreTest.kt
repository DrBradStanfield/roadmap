package com.drstanfield.healthroadmap.cloud

import android.app.Application
import android.content.Intent
import com.drstanfield.healthroadmap.record.counted
import com.drstanfield.healthroadmap.record.Original
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.rows
import com.drstanfield.healthroadmap.record.OriginalTable
import java.io.File
import com.drstanfield.healthroadmap.upload.Door
import com.drstanfield.healthroadmap.upload.FileRules
import com.drstanfield.healthroadmap.upload.UploadCache
import com.drstanfield.healthroadmap.upload.transition
import com.drstanfield.healthroadmap.upload.Upload
import com.drstanfield.healthroadmap.upload.UploadRunner
import com.drstanfield.healthroadmap.record.UploadRunnerTest
import com.drstanfield.healthroadmap.record.letterRead
import com.drstanfield.healthroadmap.chat.ChatLine
import com.drstanfield.healthroadmap.chat.ChatTable
import com.drstanfield.healthroadmap.chat.HardwareKey
import com.drstanfield.healthroadmap.chat.EducationPost
import com.drstanfield.healthroadmap.upload.UploadEntry
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.bridge.CloudRecordView
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.chat.ChatReply
import com.drstanfield.healthroadmap.chat.Question
import com.drstanfield.healthroadmap.chat.StoredChats
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.InboxPort
import com.drstanfield.healthroadmap.engine.InboxReader
import com.drstanfield.healthroadmap.engine.downloadPath
import com.drstanfield.healthroadmap.engine.inboxAnswer
import com.drstanfield.healthroadmap.upload.UploadFiles
import com.drstanfield.healthroadmap.record.CloudConnection
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engineupdates.Swap
import com.drstanfield.healthroadmap.engineupdates.SwapFacts
import com.drstanfield.healthroadmap.healthconnect.FakeLiveReader
import com.drstanfield.healthroadmap.healthconnect.LiveAccess
import com.drstanfield.healthroadmap.healthconnect.Metric
import com.drstanfield.healthroadmap.healthconnect.Readings
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunModel
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.CloudErase
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.CountingDisk
import com.drstanfield.healthroadmap.record.Disconnect
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseEvent
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.Inbox
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.SyncFile
import com.drstanfield.healthroadmap.record.checking
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.seenIt
import com.drstanfield.healthroadmap.record.units
import com.drstanfield.healthroadmap.chat.ChatFiles
import com.drstanfield.healthroadmap.reminders.Delivery
import com.drstanfield.healthroadmap.reminders.Permission
import com.drstanfield.healthroadmap.reminders.ReminderEvent
import com.drstanfield.healthroadmap.reminders.ReminderMode
import com.drstanfield.healthroadmap.reminders.Reminders
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import java.time.ZonedDateTime
import kotlinx.serialization.json.JsonArray
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import com.drstanfield.healthroadmap.bridge.CloudStep
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC6 and AC21. Only the store changes the record. */
class DropboxStoreTest {
    private val remote = FakeDropbox()
    private val phones = mutableListOf<Phone>()

    private class Second(override val files: CloudFiles) : CloudGrant {
        override val provider = "google-drive"
        override val state = MutableStateFlow<SignInState>(SignInState.None)
        val tokens = mutableListOf<String>()
        var requests = 0

        override suspend fun begin(key: Long): String {
            state.value = transition(state.value, SignInEvent.Claimed(1))
            val signed = SignedIn(ACCOUNT) { tokens.add("test-token-second") }
            state.value = transition(state.value, SignInEvent.Ended(1, SignInState.Done(signed, key)))
            return "test"
        }

        override suspend fun notKept() {
            state.value = transition(state.value, SignInEvent.NotBegun)
        }

        override suspend fun leave(): Boolean {
            state.value = transition(state.value, SignInEvent.Left)
            return true
        }

        override suspend fun accessToken(force: Boolean): TokenAnswer {
            requests++
            return tokens.firstOrNull()?.let { TokenAnswer.Token(it) } ?: TokenAnswer.Failed(TokenCause.SIGN_IN)
        }

        override fun endGrant(): Boolean {
            tokens.clear()
            return true
        }
    }

    private inner class Phone(
        val reader: FakeLiveReader? = null, cache: File? = null,
        private val drive: OneDriveRecord? = null, val inbox: InboxReader? = null, val screens: Boolean = false,
        val enabled: Boolean = inbox != null, extra: String = "",
    ) {
        private val alias = "DropboxStoreTest-${phones.size}"
        val stage = SignInStage(alias)
        val mark = java.io.File(stage.folder, "live")
        val live = reader?.let { LiveAccess(mark, it) }
        val disk = CountingDisk()
        val exports = File(cache ?: stage.folder.parentFile, "exports")
        private val file = RecordFile(stage.folder, disk, exports)
        private val http = HttpSender {
            when {
                it.url.endsWith("/oauth2/token") -> stage.send(it)
                drive != null && it.url.startsWith("https://www.googleapis.com/") -> drive.send(it)
                else -> remote.send(it)
            }
        }
        lateinit var connection: CloudConnection
        lateinit var host: EngineHost
        lateinit var box: Dropbox
        lateinit var second: Second
        lateinit var store: RecordStore
        val alarms = mutableListOf<String>()
        val consent get() = ChatFiles(stage.folder)
        private val delivery = object : Delivery {
            override fun permission() = Permission.Allowed
            override fun cancel() { alarms += "cancel" }
            override fun replace(next: ZonedDateTime?) { alarms += "replace" }
            override fun post() { alarms += "post" }
        }
        val text get() = (file.read() as RecordResult.Record).text

        init {
            phones += this
            launch(extra)
        }

        fun launch(extra: String = "") {
            if (::host.isInitialized) host.close()
            box = Dropbox(file, http, alias, drive)
            second = Second(box.files)
            val providers = if (drive == null) CloudProviders(file, http, box.files, box.signIn, second) else box.providers
            store = RecordStore(file, providers, Reminders(delivery), live, inboxEnabled = enabled, inboxReader = inbox?.let { fake -> { fake } }) { ports ->
                connection = ports.cloud as CloudConnection
                if (!screens) connection.checkInbox = null
                host = if (extra.isEmpty()) EngineHost.open(instrumentation.targetContext.assets, ports)
                else EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + extra, ports)
                host
            }
        }

        fun leave() {
            if (::host.isInitialized) host.close()
            stage.leave()
        }

        suspend fun signIn(grant: String = GRANT) {
            stage.reply = { said(200, grant) }
            assertTrue(box.signIn.returned(back(store.beginSignIn(DROPBOX)!!, "code=made-up")))
        }

        fun endGrant() {
            stage.reply = { said(400) }
        }

        suspend fun status(expected: String): CloudStep.Status {
            var last: CloudStep.Status? = null
            return withTimeoutOrNull(30_000) { store.syncStatus.first { last = it; it.status == expected } }
                ?: throw AssertionError("waited for $expected, stayed at ${last?.status} ${last?.problem}")
        }

        suspend fun problem(kind: String) {
            assertEquals(kind, status("problem").problem!!.jsonObject.getValue("kind").jsonPrimitive.content)
        }

        suspend fun save(edit: EngineEdit) {
            assertEquals(SaveResult.Saved, store.save(edit, store.opened().seen))
        }

        suspend fun switch(): String {
            val next = if (store.opened().seen.units == "si") "conventional" else "si"
            save(EngineEdit.Units(next))
            return next
        }

        suspend fun connect() {
            assertEquals(SaveResult.Saved, store.create())
            signIn()
            status("synced")
        }

        suspend fun erase(outcome: EraseOutcome) {
            store.eraser.send(EraseEvent.Asked)
            assertEquals(Erase.Finished(outcome), store.eraser.state.first { it is Erase.Finished })
            store.eraser.send(EraseEvent.Closed)
        }

        suspend fun refused() = withTimeout(30_000) { assertTrue(store.connectionRefused.first().isNotBlank()) }
    }

    /** US-83 AC40 */
    @Test fun failedInboxSweepClosesOnlyTheInbox() = runBlocking {
        val phone = Phone(inbox = InboxReader { _, _, _, _ -> error("read") }).apply { connect() }
        val leftover = File(phone.stage.folder, ".inbox.json.tmp")
        assertTrue(leftover.mkdir())
        phone.launch()
        phone.status("synced")
        assertNotNull(phone.store.opened().session)
        assertNull(phone.connection.inboxScope())
        assertNull(checkNotNull(phone.connection.inbox).ticket(download = false))
        assertNull(phone.askInbox("auto"))
        assertTrue(leftover.delete())
        phone.launch()
        phone.status("synced")
        assertNotNull(phone.connection.inboxScope())
        assertNotNull(checkNotNull(phone.connection.inbox).ticket(download = false))
    }

    /** US-83 AC40 */
    @Test fun anInterruptedUnlinkCannotCloseTheRecord() = runBlocking {
        val phone = Phone()
        assertEquals(SaveResult.Saved, phone.store.create())
        assertTrue(File(phone.stage.folder, "inbox-unlinked").mkdir())
        phone.launch()
        assertNull(phone.store.opened().session)
        assertFalse(phone.connection.launchClean)
        assertNull(phone.host.inbox)
        assertNull(phone.askInbox("enable"))
    }

    private fun inboxFolder() {
        remote.before = { request ->
            when {
                request.url.endsWith("/list_folder") -> said(200, """
                    {"has_more":false,"entries":[{".tag":"file","name":"file.pdf","id":"id:one","rev":"a",
                    "size":4,"content_hash":"${"a".repeat(64)}"}]}
                """)
                request.headers["dropbox-api-arg"] in listOf("""{"path":"rev:a"}""", """{"path":"id:one"}""") ->
                    HttpReply.Answered(200, "OK", mapOf(
                        "dropbox-api-result" to """{"id":"id:one","rev":"a"}""", "content-type" to "application/pdf",
                    ), "file".encodeToByteArray())
                else -> null
            }
        }
    }

    private suspend fun Phone.askInbox(kind: String) = withTimeout(30_000) {
        store.uploads.inboxRun("""{"kind":"$kind"}""")?.answer
    }

    private suspend fun Phone.idleInbox(): Inbox = withTimeout(30_000) {
        val inbox = checkNotNull(store.inbox)
        while (inbox.view == null || inbox.occupied) delay(10)
        inbox
    }

    private suspend fun screens(read: () -> Unit = {}): Phone {
        inboxFolder()
        return Phone(screens = true, inbox = InboxReader { _, _, _, _ ->
            read()
            letterRead().inboxAnswer(UploadFiles.Pages(1, false))
        }).apply {
            connect()
            assertEquals(true, idleInbox().view?.ask)
        }
    }

    private suspend fun Inbox.reviewPage(): Inbox.Review {
        assertEquals("show", view?.line?.command)
        run("show").join()
        return checkNotNull(review)
    }

    private suspend fun Inbox.Review.ready() = withTimeout(30_000) {
        door.runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
    }

    /** US-83 AC43–44 */
    @Test fun flagOffLeavesDropboxAlone() = runBlocking {
        inboxFolder()
        val phone = Phone(inbox = InboxReader { _, _, _, _ -> error("read") },
            enabled = com.drstanfield.healthroadmap.BuildConfig.INBOX_ENABLED, screens = true).apply { connect() }
        phone.store.resume()
        assertFalse(com.drstanfield.healthroadmap.BuildConfig.INBOX_ENABLED)
        assertNull(phone.store.inbox)
        assertNull(phone.host.inbox)
        assertFalse(remote.sent.any { it.url.contains("/list_folder") || it.url.contains("/create_folder") })
        assertFalse(phone.stage.folder.listFiles().orEmpty().any { it.name.contains("inbox") })
    }

    @Test fun returningChecksAgain() = runBlocking<Unit> {
        remote.before = { if (it.url.endsWith("/list_folder")) said(200, """{"has_more":false,"entries":[]}""") else null }
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ -> error("read") }).apply { connect() }
        val inbox = phone.idleInbox()
        assertEquals(false, inbox.view?.ask)
        inboxFolder()
        phone.store.resume()
        withTimeout(30_000) { while (inbox.view?.ask != true) delay(10) }
    }

    @Test fun aFailedAgreeReleasesTheQuestion() = runBlocking {
        inboxFolder()
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ -> error("read") })
        phone.status("onPhone")
        phone.launch("""
            ;(() => {
              const run = HealthEngine.inboxRunJson;
              HealthEngine.inboxRunJson = request => JSON.parse(request).kind === 'enable'
                ? Promise.resolve('{}') : run(request);
            })();
        """)
        phone.connect()
        val inbox = phone.idleInbox()
        assertTrue(inbox.claimQuestion())
        inbox.run("enable").join()
        assertEquals(true, inbox.view?.ask)
        assertTrue(inbox.claimQuestion())
    }

    @Test fun tapsBehindAutoReachTheEngineInOrder() = runBlocking<Unit> {
        val listing = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        remote.before = {
            if (it.url.endsWith("/list_folder")) {
                listing.complete(Unit)
                resume.await()
                said(200, """{"has_more":false,"entries":[]}""")
            } else null
        }
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ -> error("read") })
        phone.status("onPhone")
        phone.launch("""
            ;(() => {
              const run = HealthEngine.inboxRunJson, order = [];
              HealthEngine.inboxRunJson = request => {
                order.push(JSON.parse(request).kind);
                return run(request);
              };
              HealthEngine.numberJson = () => ({ ok: true, value: order.join() === 'auto,open,enable,show' ? '1' : '0' });
            })();
        """)
        phone.connect()
        withTimeout(30_000) { listing.await() }
        val inbox = checkNotNull(phone.store.inbox)
        val taps = listOf("open", "enable", "show").map(inbox::run)
        resume.complete(Unit)
        withTimeout(30_000) { for (tap in taps) tap.join() }
        assertEquals(1.0, phone.store.number("order"))
    }

    @Test fun aCheckAllowsUploadAndQueuesTheReview() = runBlocking<Unit> {
        val reading = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        inboxFolder()
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ ->
            reading.complete(Unit)
            resume.await()
            letterRead().inboxAnswer(UploadFiles.Pages(1, false))
        }).apply { connect() }
        val inbox = phone.idleInbox()
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
        val check = inbox.run("enable")
        withTimeout(30_000) { reading.await() }
        val seen = phone.store.opened().seen
        val save = async(start = CoroutineStart.UNDISPATCHED) { phone.store.saveUpload(seen, "{}", at = -1L) }
        val show = inbox.run("show")
        try {
            phone.store.firstRunUnderWay()
            assertTrue(withTimeout(30_000) { save.await() }.first is SaveResult.Refused)
            assertFalse(check.isCompleted)
            entry.open()
            assertTrue(entry.door != Door.Outside)
            assertFalse(show.isCompleted)
            entry.close()
            entry.key.join()
        } finally {
            resume.complete(Unit)
        }
        withTimeout(30_000) { check.join(); show.join() }
        val page = checkNotNull(inbox.review)
        page.ready()
        inbox.finish(page, Inbox.Ending.closed)
    }

    @Test fun offOvertakesAndCancelsQueuedWork() = runBlocking<Unit> {
        inboxFolder()
        val reading = CompletableDeferred<Unit>()
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ ->
            reading.complete(Unit)
            awaitCancellation()
        }).apply { connect() }
        val inbox = phone.idleInbox()
        val check = inbox.run("enable")
        withTimeout(30_000) { reading.await() }
        val open = inbox.run("open")
        withTimeout(30_000) { inbox.run("off").join(); check.join(); open.join() }
        assertEquals(false, inbox.view?.settings?.checked)
        assertEquals(false, inbox.view?.ask)
    }

    @Test fun failedDepartureKeepsTheLine() = runBlocking {
        val phone = screens()
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val line = checkNotNull(inbox.view?.line)
        val question = phone.store.disconnect() as Disconnect.Question
        assertEquals(Disconnect.Failed, phone.store.disconnect(Disconnect.Question(question.key + 1, question.ask)))
        assertEquals(line, inbox.view?.line)
        remote.before = { HttpReply.Unreached(-1009) }
        assertEquals("unreachable/erase", phone.delete())
        assertEquals(line, inbox.view?.line)
    }

    @Test fun notNowThenSettingsThenStop() = runBlocking {
        var reads = 0
        val phone = screens { reads++ }
        val inbox = phone.idleInbox()
        assertTrue(inbox.claimQuestion())
        assertFalse(inbox.claimQuestion())
        inbox.run("off").join()
        assertEquals(false, inbox.view?.settings?.checked)
        inbox.run("open").join()
        assertEquals(true, inbox.view?.ask)
        assertEquals(0, reads)
        inbox.run("enable").join()
        assertEquals(1, reads)
        assertFalse(phone.consent.labsAgreed())
        // Agreeing to an upload never cancels an off the Inbox still owes.
        phone.box.file.inbox.oweOff()
        val store = phone.store
        assertTrue(store.uploadConsent(store.opened().seen, store.eraser.generation.value) { phone.consent.agreeLabs() })
        assertTrue(phone.box.file.inbox.owesOff())
        assertTrue(phone.store.withdrawUpload {
            assertTrue(phone.box.file.inbox.owesOff())
            assertFalse(inbox.claim(Any()))
            assertTrue(inbox.run("auto").isCompleted)
            phone.consent.withdrawLabs()
        })
        withTimeout(30_000) { while (phone.box.file.inbox.owesOff()) delay(10) }
        assertEquals(false, inbox.view?.settings?.checked)
        assertNull(phone.box.file.inbox.load())
    }

    @Test fun aLostEndingGoesBeforeAnotherCommand() = runBlocking {
        inboxFolder()
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ ->
            letterRead().inboxAnswer(UploadFiles.Pages(1, false))
        })
        phone.status("onPhone")
        phone.launch("""
            ;(() => {
              const run = HealthEngine.inboxRunJson;
              let failures = 2;
              HealthEngine.inboxRunJson = request => JSON.parse(request).kind === 'reviewed' && failures-- > 0
                ? Promise.resolve('{}') : run(request);
            })();
        """)
        phone.connect()
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        page.ready()
        inbox.finish(page, Inbox.Ending.closed)
        phone.idleInbox()
        val question = phone.store.disconnect() as Disconnect.Question
        assertEquals(Disconnect.Failed, phone.store.disconnect(Disconnect.Question(question.key + 1, question.ask)))
        inbox.run("auto").join()
        assertEquals("show", inbox.view?.line?.command)
    }

    @Test fun offNeverWaitsForAnEnding() = runBlocking {
        inboxFolder()
        val phone = Phone(screens = true, inbox = InboxReader { _, _, _, _ ->
            letterRead().inboxAnswer(UploadFiles.Pages(1, false))
        })
        phone.status("onPhone")
        phone.launch("""
            ;(() => {
              const run = HealthEngine.inboxRunJson;
              HealthEngine.inboxRunJson = request => JSON.parse(request).kind === 'reviewed'
                ? new Promise(() => {}) : run(request);
            })();
        """)
        phone.connect()
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        page.ready()
        inbox.finish(page, Inbox.Ending.closed)
        withTimeout(30_000) { inbox.run("off").join() }
        assertEquals(false, inbox.view?.settings?.checked)
    }

    @Test fun closeThenDeclineWithoutReadingAgain() = runBlocking {
        var reads = 0
        val phone = screens { reads++ }
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val first = inbox.reviewPage()
        first.ready()
        inbox.finish(first, Inbox.Ending.closed)
        withTimeout(30_000) { while (inbox.view?.line?.command != "show" || inbox.occupied) delay(10) }
        val next = inbox.reviewPage()
        next.ready()
        inbox.finish(first, Inbox.Ending.declined)
        assertTrue(inbox.review === next)
        inbox.finish(next, Inbox.Ending.declined)
        phone.idleInbox()
        inbox.run("auto").join()
        phone.launch()
        phone.status("synced")
        assertNull(phone.idleInbox().view?.line)
        assertEquals(1, reads)
    }

    /** US-83 AC43 */
    internal fun settingsCard(draw: (UploadEntry, com.drstanfield.healthroadmap.bridge.InboxConsent) -> Unit) = runBlocking<Unit> {
        val phone = screens()
        val inbox = phone.idleInbox()
        inbox.run("off").join()
        inbox.run("open").join()
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
        val release = CompletableDeferred<Unit>()
        inbox.off { release.await(); false }
        try {
            draw(entry, checkNotNull(inbox.view?.consent))
        } finally {
            release.complete(Unit)
        }
        phone.idleInbox()
        assertEquals(true, inbox.view?.settings?.checked)
    }

    internal fun answerCard(agree: Boolean, draw: (UploadEntry, com.drstanfield.healthroadmap.bridge.InboxConsent) -> Unit) = runBlocking<Unit> {
        var reads = 0
        val phone = screens { reads++ }
        val inbox = phone.idleInbox()
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
        draw(entry, checkNotNull(inbox.view?.consent))
        withTimeout(30_000) { while (inbox.view?.ask != false || inbox.occupied) delay(10) }
        assertEquals(agree, inbox.view?.settings?.checked)
        assertEquals(if (agree) 1 else 0, reads)
    }

    internal fun preparedReview(draw: (UploadEntry, String) -> Unit) = runBlocking<Unit> {
        val phone = screens()
        val inbox = phone.idleInbox()
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        page.ready()
        draw(entry, page.decline)
        withTimeout(30_000) { while (inbox.review != null || inbox.view?.line?.command != "show") delay(10) }
    }

    /** US-83 AC44 */
    @Test fun discardedDeliveryLetsTheNextReviewOpen() = runBlocking<Unit> {
        val phone = screens()
        val inbox = phone.idleInbox()
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
        inbox.run("enable").join()
        val downloading = CompletableDeferred<Unit>()
        val resume = CompletableDeferred<Unit>()
        val answer = remote.before
        remote.before = {
            if (it.headers["dropbox-api-arg"] == """{"path":"id:one"}""") {
                downloading.complete(Unit)
                resume.await()
            }
            answer(it)
        }
        val show = inbox.run("show")
        withTimeout(30_000) { downloading.await() }
        entry.open()
        try {
            assertTrue(entry.door != Door.Outside)
            resume.complete(Unit)
            show.join()
            assertNull(inbox.review)
            withTimeout(30_000) { while (inbox.view?.line?.command != "show") delay(10) }
        } finally {
            resume.complete(Unit)
            entry.close()
            entry.key.join()
        }
        val next = inbox.reviewPage()
        next.ready()
        inbox.finish(next, Inbox.Ending.closed)
    }

    internal fun rotatingInbox(draw: (UploadEntry, String) -> Unit) = runBlocking<Unit> {
        val phone = screens()
        val inbox = phone.idleInbox()
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json")) { phone.uploadLine() }
        inbox.run("enable").join()
        entry.open()
        try {
            assertTrue(entry.door != Door.Outside)
            inbox.run("show").join()
            assertNull(inbox.review)
        } finally {
            entry.close()
            entry.key.join()
        }
        val review = inbox.reviewPage()
        review.ready()
        entry.open()
        assertEquals(Door.Outside, entry.door)
        draw(entry, review.decline)
        assertTrue(inbox.review === review)
        inbox.finish(review, Inbox.Ending.closed)
    }

    @Test fun preparedSaveUsesHeldOriginalAndSurvivesRestartBeforeEnding() = runBlocking<Unit> {
        var reads = 0
        val phone = screens { reads++ }
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        val runner = page.door.runner
        val shown = page.ready()
        runner.save(shown)
        inbox.finish(page, Inbox.Ending.declined)
        assertTrue(page === inbox.review)
        withTimeout(30_000) { runner.state.first { it is Upload.Running && it.view.done != null } }
        assertTrue(remote.files.values.any { it.bytes.contentEquals("file".encodeToByteArray()) })
        phone.launch()
        phone.status("synced")
        assertNull(phone.idleInbox().view?.line)
        assertEquals(1, reads)
    }

    @Test fun refusedSaveDoesNotRetireTheReview() = runBlocking<Unit> {
        val phone = screens()
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        val shown = page.ready()
        phone.disk.isFull = true
        page.door.runner.save(shown)
        withTimeout(30_000) {
            page.door.runner.state.first { it is Upload.Running && it.view.phase == "saveFailed" }
        }
        phone.disk.isFull = false
        assertTrue(page === inbox.review)
        inbox.finish(page, Inbox.Ending.closed)
        withTimeout(30_000) { while (inbox.view?.line?.command != "show") delay(10) }
    }

    @Test fun remoteEraseClosesPreparedReview() = runBlocking {
        val phone = screens()
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        val shown = page.ready()
        Phone().apply { connect(); delete() }
        phone.store.syncNow()
        withTimeout(30_000) { page.door.runner.state.first { it == Upload.Closed } }
        page.door.runner.save(shown)
        assertNull(inbox.review)
        // The review closes before the clean-up ends. Nothing may write the list again after it.
        withTimeout(30_000) { while (phone.box.file.counted()?.epoch != 1L) delay(10) }
        assertNull(phone.box.file.inbox.load())
        phone.store.syncNow()
        phone.idleInbox()
        delay(500)
        assertNull(phone.box.file.inbox.load())
    }

    @Test fun anotherAccountCannotTakeTheOldReview() = runBlocking {
        // Only a shared row lets a second account open, and an Inbox answer alone is not one.
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("first", appText("sample-record.json").encodeToByteArray())
        val phone = screens()
        val inbox = phone.idleInbox()
        inbox.run("enable").join()
        val page = inbox.reviewPage()
        page.ready()
        assertEquals(Disconnect.Done, phone.disconnect())
        assertNull(inbox.review)
        phone.signIn(GRANT.replace(ACCOUNT, "other"))
        phone.status("synced")
        assertEquals("other", (phone.box.files.link() as Link.Connected).account)
        assertFalse(page === inbox.review)
        assertEquals(Upload.Closed, withTimeout(30_000) { page.door.runner.state.first { it == Upload.Closed } })
    }

    /** US-83 AC42 */
    @Test fun thePortKeepsTheOriginalForReview() = runBlocking {
        var reads = 0
        val phone = Phone(inbox = InboxReader { name, bytes, _, request ->
            reads++
            assertTrue(request.allowed())
            assertTrue(request.timeoutMs > 0)
            assertEquals("file.pdf", name)
            assertEquals("file", bytes.decodeToString())
            letterRead().inboxAnswer(UploadFiles.Pages(1, false))
        }).apply { connect() }
        phone.launch("""
            ;(() => {
              const start = HealthEngine.inboxStart, run = HealthEngine.inboxRunJson;
              HealthEngine.inboxStart = port => {
                HealthEngine.inboxRunJson = request => ({
                  then: (answer, failed) => run(request).then(result => {
                    answer(result);
                    if (JSON.parse(request).kind === 'show') port('{"kind":"forget"}');
                  }, failed)
                });
                return start(port);
              };
            })();
        """)
        phone.status("synced")
        inboxFolder()
        val before = remote.sent.size
        assertNotNull(phone.askInbox("auto"))
        val asked = remote.sent.drop(before)
        assertTrue("the folder is listed before an answer", asked.any { it.url.endsWith("/list_folder") })
        assertFalse("no Inbox file is fetched before a yes", asked.any {
            it.url.endsWith("/download") && it.headers.downloadPath() != "/health-roadmap.json"
        })
        assertEquals(0, reads)
        val waiting = checkNotNull(phone.askInbox("enable"))
        assertEquals("show", waiting.view?.line?.command)
        assertEquals(1, reads)
        assertTrue(remote.sent.any { it.url.endsWith("/list_folder") })
        val port = checkNotNull(phone.host.inbox)
        assertEquals(waiting.view, port.view?.view)
        val delivery = checkNotNull(phone.store.uploads.inboxRun("""{"kind":"show"}"""))
        val review = checkNotNull(delivery.answer.review)
        val id = Json.parseToJsonElement(review.state).jsonObject.getValue("files").jsonArray.single()
            .jsonObject.getValue("id").jsonPrimitive.content
        assertEquals("file", delivery.originals.getValue(id).bytes().use { it.readBytes().decodeToString() })
        assertTrue(checkNotNull(phone.store.uploads.inboxRun("""{"kind":"auto"}""")).originals.isEmpty())
        assertEquals(1, reads)
    }

    /** US-83 AC42 */
    @Test fun noAutomaticRequestWhenOff() = runBlocking {
        var reads = 0
        val phone = Phone(inbox = InboxReader { _, _, _, _ -> reads++; error("read") }).apply { connect() }
        inboxFolder()
        assertEquals(false, phone.askInbox("off")?.view?.settings?.checked)
        phone.store.uploads.cloudFlush()
        val before = remote.sent.size
        assertEquals(false, phone.askInbox("auto")?.view?.settings?.checked)
        phone.launch()
        phone.status("synced")
        assertEquals(false, phone.askInbox("auto")?.view?.settings?.checked)
        assertEquals(true, phone.askInbox("open")?.view?.ask)
        assertFalse(remote.sent.drop(before).any { it.ticket != null })
        assertEquals(0, reads)
    }

    @Test fun queuedViewCannotReopenInboxUS83AC40() = runBlocking {
        val phone = inboxPhone()
        val cloud = phone.connection
        val scope = checkNotNull(cloud.countedScope())
        val fence = checkNotNull(cloud.inbox)
        fun view(setting: Boolean): CloudRecordView {
            val record = Json.parseToJsonElement(phone.text).jsonObject
            val profile = record.getValue("profile").jsonObject + ("inbox" to JsonPrimitive(setting))
            val text = JsonObject(record + ("profile" to JsonObject(profile)))
            return CloudRecordView(text.toString(), scope.erase, scope.session)
        }
        fun changed(view: CloudRecordView) =
            cloud.notify("changed", Json.encodeToString(CloudRecordView.serializer(), view), scope.session.toInt())
        val older = view(true)
        changed(older)
        assertNotNull(fence.ticket(true))
        changed(view(false))
        assertNull(fence.ticket(true))
        cloud.inboxView(older)
        assertNull(fence.ticket(true))
    }

    private suspend fun inboxPhone() = Phone(inbox = InboxReader { _, _, _, _ -> error("read") }).apply { connect() }

    /** US-83 AC42 */
    @Test fun stopSharingCanWriteWhileOwed() = runBlocking {
        val phone = inboxPhone()
        remote.before = { if (it.url.endsWith("/list_folder")) said(200, """{"has_more":false,"entries":[]}""") else null }
        assertEquals(true, phone.askInbox("enable")?.view?.settings?.checked)
        phone.store.uploads.cloudFlush()
        val fence = checkNotNull(phone.connection.inbox)
        val download = checkNotNull(fence.ticket(true))
        val file = phone.box.file.inbox
        file.oweOff()
        assertFalse(download.live())
        val request = HttpRequest("POST", "https://content.dropboxapi.com/2/files/download",
            mapOf("dropbox-api-arg" to """{"path":"rev:a"}"""), null, download)
        val before = remote.sent.size
        assertEquals(HttpReply.Unreached(-1008), checkNotNull(phone.connection.ports.http).send(request))
        assertEquals(before, remote.sent.size)
        assertNull(phone.connection.inboxScope())
        assertEquals(false, phone.askInbox("off")?.view?.settings?.checked)
        phone.store.uploads.cloudFlush()
        val profile = Json.parseToJsonElement(phone.text).jsonObject.getValue("profile").jsonObject
        assertEquals(Json.parseToJsonElement("false"), profile["inbox"])
        assertTrue(file.owesOff())
        file.clearOff()
        assertFalse(file.owesOff())
        assertNull(fence.ticket(false))
        assertEquals(true, phone.askInbox("open")?.view?.ask)
        phone.askInbox("enable")
        assertNotNull(checkNotNull(phone.connection.inbox).ticket(true))
    }

    /** US-83 AC40 */
    @Test fun refusedEraseRenewsTheScopeWithoutGrantingARead() = runBlocking {
        val phone = inboxPhone()
        val fence = checkNotNull(phone.connection.inbox)
        val before = checkNotNull(fence.ticket(false))
        remote.before = { HttpReply.Unreached(-1009) }
        assertEquals("unreachable/erase", phone.delete())
        assertFalse(before.live())
        assertNotNull(fence.ticket(false))
        assertNull(fence.ticket(true))
    }

    /** US-83 AC40 */
    @Test fun eachPhoneCanListAgainAfterErase() = runBlocking {
        val here = inboxPhone()
        val there = inboxPhone()
        val fences = listOf(here, there).map { checkNotNull(it.connection.inbox) }
        val before = fences.map { checkNotNull(it.ticket(false)) }
        val scope = checkNotNull(here.connection.inboxScope())
        val view = CloudRecordView(here.store.opened().text, scope.erase, scope.session)
        here.connection.notify("changed", Json.encodeToString(CloudRecordView.serializer(), view), scope.session.toInt())
        assertEquals("done/true/erased", here.delete())
        there.store.syncNow()
        withTimeout(30_000) { there.store.state.first { (it as? StoreState.Open)?.record?.seen?.epoch == 1L } }
        for (ticket in before) assertFalse(ticket.live())
        for (fence in fences) {
            assertNotNull(fence.ticket(false))
            assertNull(fence.ticket(true))
        }
    }

    private suspend fun CoroutineScope.duringTurn(phone: Phone, work: suspend () -> Unit) {
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val turn = async {
            phone.store.history(phone.store.eraser.generation.value) {
                started.complete(Unit)
                release.await()
            }
        }
        try {
            withTimeout(10_000) { started.await() }
            work()
        } finally {
            release.complete(Unit)
            turn.await()
        }
    }

    /** US-83 AC40 */
    @Test fun onlyConfirmationEndsTicketsEvenWithATurnAhead() = runBlocking {
        val phone = inboxPhone()
        val fence = checkNotNull(phone.connection.inbox)
        val ticket = checkNotNull(fence.ticket(false))
        assertTrue(phone.store.disconnect() is Disconnect.Question)
        assertTrue(ticket.live())
        val question = phone.store.disconnect() as Disconnect.Question
        assertEquals(Disconnect.Failed, phone.store.disconnect(Disconnect.Question(question.key + 1, question.ask)))
        assertNotNull(fence.ticket(false))
        val fresh = checkNotNull(fence.ticket(false))
        val request = HttpRequest("POST", "https://api.dropboxapi.com/2/files/list_folder", emptyMap(), null, fresh)
        val sender = checkNotNull(phone.connection.ports.http)
        val done = CompletableDeferred<Disconnect>()
        duringTurn(phone) {
            launch(start = CoroutineStart.UNDISPATCHED) { done.complete(phone.store.disconnect(question)) }
            assertFalse(fresh.live())
            val before = remote.sent.size
            assertEquals(HttpReply.Unreached(-1008), sender.send(request))
            assertEquals(before, remote.sent.size)
        }
        assertEquals(Disconnect.Done, done.await())
    }

    /** US-83 AC41 */
    @Test fun visibleCannotOvertakeLeavingDuringATurn() = runBlocking {
        val phone = inboxPhone()
        phone.launch("""
            ;(() => {
              let order = 0;
              HealthEngine.cloudVisible = () => { order = order * 10 + 1; return ''; };
              HealthEngine.cloudHidden = () => { order = order * 10 + 2; return ''; };
              HealthEngine.numberJson = () => ({ ok: true, value: String(order) });
            })();
        """)
        phone.status("synced")
        val before = checkNotNull(phone.store.number("order"))
        duringTurn(phone) {
            launch(start = CoroutineStart.UNDISPATCHED) { phone.store.resume() }
            phone.store.hidden()
            assertEquals(before, phone.store.number("order"))
        }
        phone.store.firstRunUnderWay()
        assertEquals(before * 100 + 12, phone.store.number("order"))
    }

    /** US-83 AC41 */
    @Test fun cancelReadStopsTheNamedPhoneJob() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val stopped = CompletableDeferred<Unit>()
        val phone = Phone(inbox = InboxReader { _, _, _, _ ->
            started.complete(Unit)
            try { awaitCancellation() } finally { stopped.complete(Unit) }
        }).apply { connect() }
        remote.before = { if (it.url.endsWith("/list_folder")) said(200, """{"has_more":false,"entries":[]}""") else null }
        phone.askInbox("enable")
        val port = InboxPort(checkNotNull(phone.connection.inboxSetup), this) { _, _ -> error("late answer") }
        val read = """{"kind":"read","id":"one","name":"file.pdf","timeoutMs":10000,
            "flags":{"ownDates":true,"undatedPrev":false,"refusedRows":true}}"""
        assertEquals("{}", port.answer(read, byteArrayOf(1), 1L))
        withTimeout(5000) { started.await() }
        assertEquals("{}", port.answer("""{"kind":"cancelRead","id":"one"}""", null, null))
        withTimeout(5000) { stopped.await() }
    }

    /** US-83 AC42 */
    @Test fun unconfirmedInboxWriteReachesTheEngine() = runBlocking {
        val phone = Phone(inbox = InboxReader { _, _, _, _ -> error("read") }).apply { connect() }
        inboxFolder()
        phone.disk.failAfterInboxRename = true
        val answer = checkNotNull(phone.askInbox("enable"))
        assertTrue(File(phone.stage.folder, "inbox.json").isFile)
        assertEquals("We couldn't save your Inbox changes on this device. Reopen your health plan.", answer.view?.line?.text)
    }

    /** US-83 AC41 */
    @Test fun leavingCutsOffTheReadAfterCloudHidden() = runBlocking {
        val reading = CompletableDeferred<Unit>()
        val stopped = CompletableDeferred<Unit>()
        val phone = Phone(inbox = InboxReader { _, _, _, _ ->
            reading.complete(Unit)
            try { awaitCancellation() } finally { stopped.complete(Unit) }
        }).apply { connect() }
        phone.launch("""
            ;(() => {
              const hide = HealthEngine.cloudHidden, start = HealthEngine.inboxStart;
              const order = [];
              HealthEngine.cloudHidden = () => {
                const result = hide();
                order.push('hidden');
                return result;
              };
              HealthEngine.inboxStart = port => start((request, bytes, done) =>
                port(request, bytes, done && (text => {
                  order.push(JSON.parse(text).local.kind);
                  done(text);
                })));
              HealthEngine.numberJson = () => ({ ok: true, value: order.join() === 'hidden,dropped' ? '1' : '0' });
            })();
        """)
        phone.status("synced")
        inboxFolder()
        val answer = async { phone.askInbox("enable") }
        withTimeout(20_000) { reading.await() }
        phone.store.hidden()
        withTimeout(20_000) { stopped.await() }
        assertFalse(checkNotNull(answer.await()).busy)
        assertEquals(1.0, phone.store.number("order"))
    }

    /** US-83 AC20 */
    @Test fun connectedUploadStartsAtConsentOrSources() = runBlocking<Unit> {
        val phone = Phone().apply { connect() }
        val app = instrumentation.targetContext.applicationContext as Application
        val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
        try {
            entry.open()
            withTimeout(20_000) { while (entry.door != Door.Consent && entry.door != Door.Sources) delay(20) }
            phone.delete()
            withTimeout(20_000) { entry.key.join() }
            assertEquals(Door.Changed, entry.door)
        } finally {
            entry.close()
        }
    }

    private fun Phone.uploadLine(): ChatLine {
        consent.agreeLabs()
        return ChatLine(consent, HardwareKey(), EducationPost(), ChatTable(appText("shared-chat.json")), { _, _ -> null })
    }

    private suspend fun Phone.letter(scope: CoroutineScope, line: ChatLine) =
        UploadRunner(scope, store, store.opened().seen, UploadRunnerTest.Held(), line) { _, _, _ -> letterRead() }

    private fun review(cache: File? = null, extra: String = "", check: suspend Phone.(UploadRunner, Upload.Running) -> Unit) = runBlocking<Unit> {
        withTimeout(60_000) {
            val phone = Phone(cache = cache, extra = extra).apply { connect() }
            val line = phone.uploadLine()
            val runner = phone.letter(this, line)
            try {
                runner.pick()
                val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
                check(phone, runner, shown)
            } finally {
                runner.close()
            }
        }
    }

    private suspend fun UploadRunner.saveLetter(shown: Upload.Running) {
        save(shown)
        state.first { it is Upload.Running && it.view.phase == "done" }
    }

    @Test fun pickerAndReviewDoorTable() = review { runner, _ ->
        val rules = FileRules(checkNotNull(store.uploads.uploadRules()))
        UploadCache(instrumentation.targetContext, rules).use { cache ->
            val busy = Door.Busy()
            val pick = Door.Picking(cache)
            val page = Door.Review(runner)
            val stop = Door.Withdrawing()
            // US-83 AC12
            assertEquals(Swap.InPlace, SwapFacts(door = Door.Outside).decision())
            for (door in listOf(busy, pick, page, stop, Door.StillSharing, Door.Consent, Door.Sources, Door.Failed)) {
                assertEquals(Swap.Wait, SwapFacts(door = door).decision())
            }
            for ((from, next, expected) in listOf(
                Triple(busy, pick, pick), Triple(pick, busy, busy), Triple(pick, Door.Failed, Door.Failed),
                Triple(pick, Door.Changed, Door.Changed), Triple(page, Door.Changed, Door.Changed),
                Triple(busy, page, page), Triple(page, busy, page), Triple(page, stop, stop),
                Triple(pick, Door.Outside, Door.Outside), Triple(page, Door.Outside, Door.Outside),
                Triple(Door.Outside, page, Door.Outside), Triple(stop, page, stop),
            )) assertEquals(expected, transition(from, next))
        }
    }

    /** US-83 AC20 */
    @Test fun withdrawalCannotInterruptAnOriginalWrite() = duringOriginalWrite {}

    internal fun duringOriginalWrite(check: (UploadRunner) -> Unit) = runBlocking<Unit> {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            val line = phone.uploadLine()
            val app = instrumentation.targetContext.applicationContext as Application
            val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json")) { line }
            try {
                entry.open()
                while (entry.door is Door.Busy) delay(20)
                assertEquals(Door.Sources, entry.door)
                entry.pick {}
                while (entry.door is Door.Busy) delay(20)
                entry.review(entry.door as Door.Picking) { phone.letter(this, line) }
                while (entry.door is Door.Busy) delay(20)
                holdWrite(entry, check)
            } finally {
                entry.close()
            }
        }
    }

    private suspend fun holdWrite(entry: UploadEntry, check: (UploadRunner) -> Unit) {
        val page = entry.door as Door.Review
        val runner = page.runner
        val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
        val writing = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        remote.before = { request ->
            if (request.url.endsWith("/upload") && request.body?.contentEquals(byteArrayOf(1)) == true && writing.complete(Unit)) release.await()
            null
        }
        runner.save(shown)
        try {
            writing.await()
            assertEquals("saving", (runner.state.value as Upload.Running).view.phase)
            entry.withdraw()
            assertEquals(page, entry.door)
            check(runner)
        } finally {
            release.complete(Unit)
        }
        runner.state.first { it is Upload.Running && it.view.done != null }
        assertEquals(page, entry.door)
        assertTrue(remote.files.values.any { it.bytes.contentEquals(byteArrayOf(1)) })
    }

    /** US-83 AC20 */
    internal fun afterUploadDisconnect(check: (UploadEntry) -> Unit) = runBlocking<Unit> {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            val release = CompletableDeferred<Unit>()
            remote.before = { release.await(); null }
            phone.launch()
            phone.store.opened()
            phone.status("connecting")
            val app = instrumentation.targetContext.applicationContext as Application
            val entry = UploadEntry(app, phone.store, this, appText("shared-constants.json"))
            try {
                entry.open()
                assertEquals(Door.Outside, entry.door)
                release.complete(Unit)
                phone.status("synced")
                entry.open()
                while (entry.door is Door.Busy) delay(20)
                assertTrue(entry.door == Door.Consent || entry.door == Door.Sources)
                assertEquals(Disconnect.Done, phone.disconnect())
                entry.key.join()
                assertEquals(Door.Changed, entry.door)
                check(entry)
                entry.close()
                assertEquals(Door.Outside, entry.door)
            } finally {
                release.complete(Unit)
                entry.close()
            }
        }
    }

    /** US-83 AC20 */
    @Test fun pickerSurvivesASecondOpenAfterAProblem() = runBlocking<Unit> {
        val phone = Phone().apply { connect() }
        remote.before = { HttpReply.Unreached(-1009) }
        phone.launch()
        phone.status("problem")
        val seen = phone.store.opened().seen
        assertNull(seen.session)
        val at = phone.store.eraser.generation.value
        remote.before = { null }
        phone.store.resume()
        phone.status("synced")
        assertNotNull(phone.store.uploadRecord(seen, at)?.session)
        phone.delete()
        assertNull(phone.store.uploadRecord(seen, at))
    }

    /** US-83 AC20 */
    @Test fun disconnectAfterDoneKeepsTheReceipt() = review { runner, shown ->
        val done = runner.completed(shown)
        val page = Door.Review(runner)
        assertEquals(page, transition(page, Door.Changed, done))
        assertEquals(Door.Changed, transition(page, Door.Changed, shown))
        assertEquals(Disconnect.Done, disconnect())
        assertTrue((runner.state.value as? Upload.Running)?.view?.done != null)
        assertTrue(runner.keepsResult())
    }

    /** US-83 AC20 */
    @Test fun doubtfulSessionWriteWarnsOnce() = review { runner, shown ->
        disk.failAfterRename = true
        runner.save(shown)
        assertEquals(Upload.NotConfirmed, runner.state.first { it == Upload.NotConfirmed || it == Upload.Closed ||
            it is Upload.Running && it.view.done != null })
        assertTrue("## Plan" in text)
    }

    /** US-83 AC5 */
    @Test fun anUnreadableUploadAnswerStillShowsAsWaiting() = review(extra = """
        ;(() => {
          const save = HealthEngine.uploadSaveJson;
          HealthEngine.uploadSaveJson = async (...args) => {
            const answer = await save(...args);
            const text = typeof answer === 'string' ? answer : answer.value;
            return text && JSON.parse(text).record ? '{' : answer;
          };
        })();
    """) { runner, shown ->
        remote.before = { request ->
            HttpReply.Unreached(-1009).takeIf { request.url.endsWith("/upload") && "health-roadmap.json" in request.headers["dropbox-api-arg"].orEmpty() }
        }
        runner.save(shown)
        assertEquals(Upload.NotConfirmed, runner.state.first { it == Upload.NotConfirmed || it == Upload.Closed ||
            it is Upload.Running && it.view.phase in listOf("done", "review") && it !== shown })
        assertTrue("## Plan" in text)
        assertTrue(store.latestSync?.answer?.status in listOf("saving", "problem"))
    }

    internal fun withOriginal(bytes: ByteArray, show: (RecordStore) -> Unit) = review(instrumentation.targetContext.cacheDir) { runner, shown ->
        runner.completed(shown)
        val ref = remote.files.keys.single { !it.endsWith(".json") }
        remote.files[ref] = FakeDropbox.Kept("preview", bytes)
        show(store)
    }

    /** US-83 AC4 */
    @Test fun slowOriginalAllowsAValueSaveAndLeavesNoCopyAfterErase() = review(instrumentation.targetContext.cacheDir) { runner, shown ->
        runner.completed(shown)
        val row = checkNotNull(store.opened().health.screen.myData.documents).others.single()
        val folders = Json.decodeFromString<OriginalTable>(appText("originals.json")).folders
        val copies = File(instrumentation.targetContext.cacheDir, "originals")
        val copy = File(copies, "held/document.pdf")
        val downloading = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val ref = remote.files.keys.single { !it.endsWith(".json") }
        remote.before = { request ->
            if (request.url.endsWith("/download") && request.headers.values.any { ref in it }) {
                val answer = synchronized(remote) { remote.answer(request) }
                downloading.complete(Unit)
                release.await()
                answer
            } else null
        }
        coroutineScope {
            val preview = async { store.preview(row, folders, copy) }
            try {
                downloading.await()
                val sample = rows(StoreStage.sample, "weight").first()
                save(weight(sample.getValue("value").jsonPrimitive.double, NOW.take(10)))
                assertFalse(preview.isCompleted)
                assertEquals("done/true/erased", delete())
            } finally {
                release.complete(Unit)
            }
            assertEquals(Original.Problem.Failed, preview.await())
            assertFalse(copies.walkTopDown().any { it.isFile })
        }
    }

    /** US-83 AC4 */
    @Test fun disconnectAndEraseClearCopiesFromTheCurrentStore() = review(instrumentation.targetContext.cacheDir) { runner, shown ->
        runner.completed(shown)
        val row = checkNotNull(store.opened().health.screen.myData.documents).others.single()
        val table = Json.decodeFromString<OriginalTable>(appText("originals.json"))
        val copy = File(exports.parentFile, "originals/one/document.pdf")
        suspend fun open() = store.preview(row, table.folders, copy)
        disk.mainRead = false
        assertTrue(kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { open() } is Original.Showing)
        assertFalse(disk.mainRead)
        assertTrue(copy.readBytes().contentEquals(byteArrayOf(1)))
        assertTrue(copy.parentFile!!.deleteRecursively())
        remote.before = { HttpReply.Unreached(-1009) }
        assertEquals(Original.Problem.Offline, open())
        remote.before = { null }
        val ref = remote.files.keys.single { !it.endsWith(".json") }
        assertFalse(box.files.allowsDownload(ref))
        assertFalse(box.files.allowsDownload("/Scans/../a.pdf"))
        remote.files.remove(ref)
        assertEquals(Original.Problem.Missing, open())
        assertFalse(copy.exists())
        copy.parentFile!!.mkdirs()
        copy.writeBytes(byteArrayOf(1))
        assertEquals(Disconnect.Done, disconnect())
        assertFalse(copy.exists())
        assertEquals(Original.Problem.Absent, open())
        val local = File(stage.folder, "originals$ref")
        local.parentFile!!.mkdirs()
        local.writeBytes(byteArrayOf())
        assertEquals(Original.Problem.Failed, open())
        local.writeBytes(byteArrayOf(2))
        disk.mainRead = false
        assertTrue(kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { open() } is Original.Showing)
        assertFalse(disk.mainRead)
        assertTrue(copy.readBytes().contentEquals(byteArrayOf(2)))
        disk.isFull = true
        store.erases()
        assertTrue(local.isFile)
        store.seenIt()
        disk.isFull = false
        store.erases()
        assertFalse(copy.exists())
        assertFalse(local.exists())
    }

    @Test fun uploadReachesBothCopies() = review { runner, shown ->
        runner.saveLetter(shown)
        assertTrue("## Plan" in text && "## Plan" in remote.record!!)
        assertTrue(remote.files.values.any { it.bytes.contentEquals(byteArrayOf(1)) })
        assertEquals(0, box.files.pending("get"))
    }

    @Test fun eraseElsewhereEndsReview() = review { runner, shown ->
        val seen = store.opened().seen
        Phone().apply { connect(); delete() }
        store.syncNow()
        runner.state.first { it == Upload.Closed }
        runner.save(shown)
        assertTrue(store.saveUpload(seen, shown.state).first is SaveResult.Refused)
        assertEquals(1L, OnFile(text).epoch)
        assertFalse("## Plan" in text || "## Plan" in remote.record!!)
    }

    @Test fun eraseWhileTheOriginalIsSendingCannotRestoreTheLetter() = review { runner, shown ->
        val other = Phone().apply { connect() }
        val sending = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        remote.before = { request ->
            if (request.url.endsWith("/upload") && sending.complete(Unit)) release.await()
            null
        }
        runner.save(shown)
        try {
            sending.await()
            other.delete()
            host.call(EngineDoor.CLOUD_REFRESH, emptyList())
        } finally {
            release.complete(Unit)
        }
        runner.state.first { it == Upload.Closed }
        store.firstRunUnderWay()
        assertEquals(1L, OnFile(text).epoch)
        assertFalse("## Plan" in text || "## Plan" in remote.record!!)
    }

    @Test fun disconnectAndReopenEndReview() = review { runner, shown ->
        val seen = store.opened().seen
        assertEquals(Disconnect.Done, disconnect())
        runner.state.first { it == Upload.Closed }
        assertTrue(store.saveUpload(seen, shown.state).first is SaveResult.Refused)
        signIn()
        status("synced")
        assertTrue(store.saveUpload(seen, shown.state).first is SaveResult.Refused)
        assertFalse("## Plan" in text || "## Plan" in remote.record!!)
    }

    @Test fun refreshWhileSendingCannotDrawOverTheUpload() = review { runner, shown ->
        val other = Phone().apply { connect() }
        val expected = other.switch()
        other.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        val refreshed = CompletableDeferred<Unit>()
        remote.before = { request ->
            if (request.url.endsWith("/upload") && refreshed.complete(Unit)) {
                host.call(EngineDoor.CLOUD_REFRESH, emptyList())
            }
            null
        }
        runner.saveLetter(shown)
        assertTrue(refreshed.isCompleted)
        val open = store.opened()
        assertEquals(expected, open.seen.units)
        assertTrue("## Plan" in open.text)
    }

    @Test fun conflictingUploadKeepsBothEdits() = review { runner, shown ->
        val other = Phone().apply { connect() }
        val expected = other.switch()
        other.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        other.status("synced")
        val conflict = CompletableDeferred<Unit>()
        remote.before = { request ->
            if (request.url.endsWith("/upload") && request.headers.values.any { "health-roadmap.json" in it } && conflict.complete(Unit)) {
                said(409, """{"error_summary":"path/conflict/file/"}""")
            } else null
        }
        runner.saveLetter(shown)
        assertTrue(conflict.isCompleted)
        for (copy in listOf(text, remote.record!!)) {
            assertEquals(expected, units(copy))
            assertTrue("## Plan" in copy)
        }
    }

    private suspend fun UploadRunner.completed(shown: Upload.Running): Upload.Running {
        save(shown)
        val result = state.first { it == Upload.NotConfirmed || it == Upload.Closed || it is Upload.Running && it.view.done != null }
        assertTrue(result is Upload.Running)
        return result as Upload.Running
    }

    /** US-83 AC20. The phone confirmed its write before Dropbox failed. */
    @Test fun offlineUploadStaysOnPhoneUntilSync() = review { runner, shown ->
        remote.before = { HttpReply.Unreached(-1009) }
        assertFalse(runner.completed(shown).view.done?.unstored.isNullOrBlank())
        problem("unreachable")
        assertTrue("## Plan" in text && "## Plan" !in remote.record!!)
        assertTrue(box.files.pending("get") > 0)
        remote.before = { null }
        store.syncNow()
        status("synced")
        assertFalse(remote.files.values.any { it.bytes.contentEquals(byteArrayOf(1)) })
        assertTrue("## Plan" in remote.record!!)
    }

    @Test fun lostRecordReplyKeepsTheConfirmedPhoneOutcome() = review { runner, shown ->
        remote.before = { request ->
            if (request.url.endsWith("/upload") && request.headers.values.any { "health-roadmap.json" in it }) {
                synchronized(remote) { remote.answer(request) }
                HttpReply.Unreached(-1005)
            } else null
        }
        assertEquals(null, runner.completed(shown).view.done?.unstored)
        assertTrue("## Plan" in text && "## Plan" in remote.record!!)
        assertTrue(box.files.pending("get") > 0)
    }

    @Test fun expiredGrantKeepsThePhoneCopy() = review { runner, shown ->
        endGrant()
        remote.before = { said(401) }
        runner.completed(shown)
        problem("sign-in")
        assertTrue("## Plan" in text && "## Plan" !in remote.record!!)
        assertTrue(box.files.pending("get") > 0)
    }

    @After
    fun leave() = phones.forEach { it.leave() }

    private suspend fun Phone.disconnect(): Disconnect {
        val question = store.disconnect() as Disconnect.Question
        return store.disconnect(question)
    }

    @Test fun onlyANewConnectionAsksForTheChooser() {
        val first = driveRequest(null, AuthorizationUse.SignIn)
        assertEquals(AuthorizationRequest.Prompt.SELECT_ACCOUNT, first.prompt)
        assertEquals(null, first.account)
        assertEquals(AuthorizationRequest.Prompt.NOT_SET, driveRequest(null, AuthorizationUse.Renew).prompt)
        val again = driveRequest("hint", AuthorizationUse.SignIn)
        assertEquals(AuthorizationRequest.Prompt.NOT_SET, again.prompt)
        assertEquals("hint", again.account?.name)
    }

    private suspend fun Phone.connectDrive(): DriveSignIn {
        val grant = authorizeDrive()
        status("synced")
        assertTrue(OnFile(text).ids.isNotEmpty())
        assertEquals("hint", grant.hint)
        return grant
    }

    private suspend fun Phone.authorizeDrive(): DriveSignIn {
        status("onPhone")
        val grant = checkNotNull(box.drive)
        store.beginSignIn(grant.provider)
        val consent = withTimeout(10_000) { grant.state.first { it is SignInState.Consent } } as SignInState.Consent
        grant.returned(consent, Intent())
        return grant
    }

    @Test fun driveDeliversAnOwedEraseAfterRestart() = owedErase(true)

    @Test fun driveDeliversAnOwedEraseWhenOnline() = owedErase(false)

    private fun owedErase(restart: Boolean) = runBlocking<Unit> {
        val drive = OneDriveRecord(appText("sample-record.json"))
        val phone = Phone(drive = drive)
        phone.connectDrive()
        drive.before = { if (it.method == "PATCH") HttpReply.Unreached(-1009) else null }
        assertTrue(phone.delete().startsWith("waiting/"))
        assertTrue(phone.box.files.pendingErase(null, null).isNotEmpty())
        assertFalse(OnFile(drive.record).isEmpty)
        drive.before = { null }
        if (restart) phone.launch() else phone.store.online()
        phone.status("synced")
        if (restart) assertEquals(listOf(null, "hint"), drive.hints)
        assertTrue(OnFile(drive.record).isEmpty)
        assertEquals(OnFile(phone.text).erasedAt, OnFile(drive.record).erasedAt)
        assertEquals("", phone.box.files.pendingErase(null, null))
    }

    /** US-83 AC21 */
    @Test fun offlineEditGoesUpWhenOnline() = runBlocking<Unit> {
        for (drive in listOf(null, OneDriveRecord(appText("sample-record.json")))) {
            val phone = Phone(drive = drive)
            if (drive == null) phone.connect() else phone.connectDrive()
            if (drive == null) remote.before = { HttpReply.Unreached(-1009) }
            else drive.before = { HttpReply.Unreached(-1009) }
            val expected = phone.switch()
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            phone.problem("unreachable")
            assertTrue(phone.box.files.pending("get") > 0)
            remote.before = { null }
            drive?.before = { null }
            phone.store.online()
            phone.status("synced")
            assertEquals(expected, units(drive?.record ?: checkNotNull(remote.record)))
            assertEquals(0, phone.box.files.pending("get"))
        }
    }

    @Test fun simultaneousFirstCreatesKeepBothPhonesRows() = runBlocking<Unit> {
        val drive = OneDriveRecord("")
        val pair = List(2) { Phone(drive = drive) }
        val row = rows(appText("sample-record.json"), "weight").first()
        for (phone in pair) {
            assertEquals(SaveResult.Saved, phone.store.create())
            phone.save(weight(row.getValue("value").jsonPrimitive.double, NOW.take(10)))
        }
        val ids = pair.flatMap { OnFile(it.text).ids }.toSet()
        assertTrue(ids.size >= 2)
        val arrived = java.util.concurrent.atomic.AtomicInteger()
        val both = CompletableDeferred<Unit>()
        drive.before = {
            if (it.method == "POST" && "uploadType=multipart" in it.url) {
                if (arrived.incrementAndGet() == 2) both.complete(Unit)
                both.await()
            }
            null
        }
        pair.forEach { it.authorizeDrive() }
        withTimeout(30_000) { both.await() }
        pair.forEach { it.status("synced") }
        assertEquals(2, drive.copies.size)
        assertTrue(OnFile(drive.record).ids.containsAll(ids))
    }

    @Test fun damagedDuplicateHoldsAnOrdinarySave() = runBlocking<Unit> {
        val drive = OneDriveRecord(appText("sample-record.json"))
        val phone = Phone(drive = drive)
        phone.connectDrive()
        val old = drive.record
        drive.copies["second"] = "{"
        phone.switch()
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        phone.status("problem")
        assertTrue(phone.box.files.pending("get") > 0)
        assertTrue(old == drive.record && drive.copies["second"] == "{")
    }

    @Test fun driveRefusalsKeepThePhoneEdit() = runBlocking<Unit> {
        for (code in listOf(401, 403, 429, 503)) {
            val drive = OneDriveRecord(appText("sample-record.json"))
            val phone = Phone(drive = drive)
            phone.connectDrive()
            val old = drive.record
            drive.before = { if (it.method == "PATCH") said(code) else null }
            val expected = phone.switch()
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            phone.status("problem")
            assertEquals(expected, units(phone.text))
            assertTrue(old == drive.record && phone.box.files.pending("get") > 0)
        }
    }

    @Test fun driveVersionMovesBeforePatch() = runBlocking<Unit> {
        val drive = OneDriveRecord(appText("sample-record.json"))
        val phone = Phone(drive = drive)
        val other = Phone(drive = drive)
        phone.connectDrive()
        other.connectDrive()
        val reads = java.util.concurrent.atomic.AtomicInteger()
        val old = OnFile(drive.record).ids
        drive.before = { request ->
            if (request.url.endsWith("?fields=version") && reads.incrementAndGet() == 2) {
                val row = rows(other.text, "weight").first()
                other.save(weight(row.getValue("value").jsonPrimitive.double, NOW.take(10)))
                other.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            }
            null
        }
        val expected = phone.switch()
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        phone.status("synced")
        val added = OnFile(other.text).ids - old
        assertTrue(added.isNotEmpty())
        assertTrue(OnFile(drive.record).ids.containsAll(added))
        assertEquals(expected, units(drive.record))
    }

    @Test fun lostDriveReplyKeepsTheEditAcrossRestart() = runBlocking<Unit> {
        val drive = OneDriveRecord(appText("sample-record.json"))
        val phone = Phone(drive = drive)
        phone.connectDrive()
        val lost = CompletableDeferred<Unit>()
        drive.before = { request ->
            if (request.method == "PATCH" && lost.complete(Unit)) {
                drive.reply(request)
                HttpReply.Unreached(-1005)
            } else null
        }
        val expected = phone.switch()
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        assertTrue(lost.isCompleted)
        assertEquals(expected, units(drive.record))
        assertEquals(expected, units(phone.text))
        phone.launch()
        phone.status("synced")
        assertEquals(expected, phone.store.opened().seen.units)
        assertEquals(0, phone.box.files.pending("get"))
    }

    @Test fun aHungAuthorizationLeavesTheStoreFreeToSaveAValue() = runBlocking<Unit> {
        val drive = OneDriveRecord(appText("sample-record.json"))
        val phone = Phone(drive = drive)
        assertEquals(SaveResult.Saved, phone.store.create())
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        drive.ask = { entered.complete(Unit); release.await(); Authorization.Failed(SignInFailure.DECLINED) }
        val grant = checkNotNull(phone.box.drive)
        launch { phone.store.beginSignIn(grant.provider) }
        try {
            withTimeout(10_000) {
                entered.await()
                val row = rows(drive.record, "weight").first()
                phone.save(weight(row.getValue("value").jsonPrimitive.double, NOW.take(10)))
                assertTrue(rows(phone.text, "weight").isNotEmpty())
            }
        } finally {
            release.complete(Unit)
        }
    }

    @Test fun afterDriveEraseDropboxIsEmpty() = afterDriveErase { null }

    @Test fun afterDriveEraseDropboxHasAnOldCopy() = afterDriveErase { it }

    @Test fun afterDriveEraseDropboxHasAnotherRecord() = afterDriveErase {
        val other = Phone()
        assertEquals(SaveResult.Saved, other.store.create())
        other.save(EngineEdit.LpaUnit("mg/L"))
        other.text
    }

    private fun afterDriveErase(copy: suspend (String) -> String?) = runBlocking<Unit> {
        val old = appText("sample-record.json")
        val drive = OneDriveRecord(old)
        val phone = Phone(drive = drive)
        val grant = phone.connectDrive()
        assertTrue(phone.delete().startsWith("done/"))
        assertTrue(grant.accessToken(true) is TokenAnswer.Token)
        assertEquals("hint", drive.hints.last())
        assertTrue(OnFile(drive.record).isEmpty)
        assertEquals(Disconnect.Done, phone.disconnect())
        assertEquals(RecordResult.Absent, phone.box.file.read(SyncFile.DRIVE_HINT))
        val erased = phone.text
        val removed = OnFile(erased).erasedIds
        assertTrue(removed.isNotEmpty())
        val cloud = copy(old)
        if (cloud != null) remote.files["/health-roadmap.json"] = FakeDropbox.Kept("before", cloud.encodeToByteArray())
        phone.signIn()
        if (cloud != null && cloud != old) {
            phone.refused()
            assertEquals(Link.None, phone.box.files.link())
            assertTrue(phone.text == erased && remote.record == cloud)
        } else {
            phone.status("synced")
            for (text in listOf(phone.text, checkNotNull(remote.record))) {
                val saved = OnFile(text)
                assertTrue(saved.isEmpty && saved.epoch > 0)
                assertTrue(saved.erasedIds.containsAll(removed))
            }
        }
    }

    @Test
    fun disconnectThenConnectDropsBothOldGrants() = runBlocking {
        val phone = Phone()
        phone.second.tokens.add("test-token-leftover")
        phone.connect()
        assertTrue(phone.second.tokens.isEmpty())
        assertTrue(phone.box.file.read(SyncFile.TOKENS) is RecordResult.Record)
        phone.second.tokens.add("test-token-leftover")
        assertEquals(Disconnect.Done, phone.disconnect())
        assertTrue(phone.second.tokens.isEmpty())
        assertEquals(RecordResult.Absent, phone.box.file.read(SyncFile.TOKENS))
        assertTrue(phone.box.tokens.keep(SavedTokens("test-token-old", "test-refresh-old", Long.MAX_VALUE)))
        remote.before = { HttpReply.Unreached(-1009) }
        phone.store.beginSignIn(phone.second.provider)
        phone.status("problem")
        assertEquals(phone.second.provider, (phone.box.files.link() as Link.Connected).provider)
        assertTrue(phone.second.requests > 0)
        assertEquals("Bearer test-token-second", remote.sent.last().headers["Authorization"])
        assertEquals(RecordResult.Absent, phone.box.file.read(SyncFile.TOKENS))
    }

    @Test
    fun aDifferentProviderCannotOpenAnOwedEraseEvenWithTheSameAccount() = runBlocking {
        val phone = Phone().apply { prepare() }
        remote.before = { if (it.url.endsWith("/upload")) HttpReply.Unreached(-1009) else null }
        phone.second.tokens.add("test-token-leftover")
        assertTrue(phone.delete().startsWith("waiting/"))
        assertTrue(phone.second.tokens.isEmpty())
        assertTrue(phone.box.file.read(SyncFile.TOKENS) is RecordResult.Record)
        val owed = phone.box.files.pendingErase(null, null)
        assertTrue(owed.isNotEmpty())
        assertTrue(phone.box.file.keep(SyncFile.PROVIDER, phone.second.provider))
        phone.launch()
        withTimeout(30_000) { phone.store.state.first { it is StoreState.Closed } }
        assertEquals(0, phone.second.requests)
        assertEquals("", phone.box.files.pendingErase(null, null))
        assertTrue(phone.box.file.keep(SyncFile.PROVIDER, DROPBOX))
        assertEquals(owed, phone.box.files.pendingErase(null, null))
    }

    @Test
    fun aReturnFromADifferentConnectionCannotReplaceTheGrant() = runBlocking {
        val phone = Phone().apply { connect() }
        val before = phone.store.opened().session
        val address = phone.box.signIn.begin(17)!!
        assertTrue(phone.box.signIn.returned(back(address, "code=late")))
        withTimeout(30_000) { phone.box.signIn.state.first { it == SignInState.Failed(SignInFailure.NOT_KEPT) } }
        phone.store.firstRunUnderWay()
        assertEquals(before, phone.store.opened().session)
        assertEquals("synced", withTimeout(30_000) { phone.store.syncStatus.first() }.status)
    }

    @Test
    fun aReturnAfterRestartSaysTheGrantWasNotKept() = runBlocking {
        val phone = Phone().apply { connect() }
        val address = phone.store.beginSignIn(DROPBOX)!!
        phone.launch()
        phone.status("synced")
        assertTrue(phone.box.signIn.returned(back(address, "code=late")))
        withTimeout(30_000) { phone.box.signIn.state.first { it is SignInState.Failed } }
        assertEquals(SignInState.Failed(SignInFailure.NOT_KEPT), phone.box.signIn.state.value)
    }

    @Test
    fun aStopDuringCopyDownReopensDropbox() = runBlocking {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            val asked = CompletableDeferred<Unit>()
            remote.before = { asked.complete(Unit); awaitCancellation() }
            val question = phone.store.disconnect() as Disconnect.Question
            val old = phone.store
            val closing = launch { old.disconnect(question) }
            asked.await()
            assertTrue(phone.box.files.link() is Link.Connected)
            closing.cancel()
            remote.before = { null }
            phone.launch()
            phone.status("synced")
            assertTrue(phone.box.files.link() is Link.Connected)
        }
    }

    @Test
    fun aFullPhoneLeavesWithTheRecordItHad() = runBlocking {
        val phone = Phone().apply { connect() }
        val other = Phone().apply { connect() }
        other.switch()
        other.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        val before = phone.text
        val cloud = remote.record
        phone.disk.isFull = true
        assertEquals(Disconnect.NothingCopied, phone.disconnect())
        assertEquals(Link.None, phone.box.files.link())
        assertTrue(phone.text == before && remote.record == cloud)
    }

    @Test
    fun disconnectCopiesDownTheOtherPhonesEditBeforeLeaving() = copyDown(null)

    @Test fun earlierProviderSurvivesDisconnectAndRelaunchUS83AC60() = runBlocking {
        val phone = Phone().apply { connect() }
        assertEquals(Disconnect.Done, phone.disconnect())
        phone.status("onPhone")
        assertEquals(DROPBOX, phone.store.latestSync?.earlier)
        phone.launch()
        phone.status("onPhone")
        assertEquals(DROPBOX, phone.store.latestSync?.earlier)
    }

    @Test fun pullNeedsTheCurrentSessionAndEraseUS83AC59() = runBlocking {
        val other = Phone().apply { connect() }
        val phone = Phone().apply { connect() }
        val store = phone.store
        val seen = store.opened().seen
        val expected = other.switch()
        other.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        val before = remote.sent.size
        with(seen) {
            store.pullCloud(Seen(erase, epoch, units, lpaUnit, choices, checkNotNull(session) + 1))
            store.pullCloud(Seen(erase + "old", epoch, units, lpaUnit, choices, session))
            store.pullCloud(Seen(erase, epoch + 1, units, lpaUnit, choices, session))
        }
        store.eraser.send(EraseEvent.Interrupted)
        store.pullCloud(seen)
        store.eraser.send(EraseEvent.Closed)
        assertEquals(before, remote.sent.size)
        assertEquals(seen.units, store.opened().seen.units)
        val asked = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        remote.before = { asked.complete(Unit); release.await(); null }
        withTimeout(30000) {
            val pull = async { store.pullCloud(seen) }
            try {
                asked.await()
                assertFalse(pull.isCompleted)
            } finally {
                release.complete(Unit)
            }
            pull.await()
        }
        phone.status("synced")
        assertEquals(expected, store.opened().seen.units)
    }

    @Test fun driveCopiesDownBeforeConnectingDropbox() = copyDown(OneDriveRecord(appText("sample-record.json")))

    private fun copyDown(drive: OneDriveRecord?) = runBlocking<Unit> {
        suspend fun connected() = Phone(drive = drive).apply { if (drive == null) connect() else connectDrive() }
        val first = connected()
        val second = connected()
        val expected = first.switch()
        first.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        val before = drive?.record ?: remote.record
        assertEquals(Disconnect.Done, second.disconnect())
        assertTrue((drive?.record ?: remote.record) == before && before != null)
        assertEquals(Link.None, second.box.files.link())
        assertEquals(expected, second.store.opened().seen.units)
        assertEquals(null, second.store.opened().session)
        second.launch()
        second.status("onPhone")
        assertEquals(expected, units(second.text))
        second.signIn(GRANT.replace(ACCOUNT, "other"))
        second.status("synced")
        assertEquals("other", (second.box.files.link() as Link.Connected).account)
    }

    @Test
    fun disconnectKeepsThePhoneEditWhenDropboxCannotTakeIt() = runBlocking {
        for (failure in listOf(401, 409, 0)) {
            remote.files.clear()
            val phone = Phone().apply { connect() }
            phone.endGrant()
            remote.before = {
                when (failure) {
                    401 -> said(401)
                    409 -> if (it.url.endsWith("/upload")) said(409, """{"error_summary":"path/insufficient_space/"}""") else null
                    else -> HttpReply.Unreached(-1009)
                }
            }
            val expected = phone.switch()
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            if (failure == 401) {
                phone.launch()
                phone.problem("sign-in")
            }
            assertEquals(if (failure == 409) Disconnect.Done else Disconnect.NothingCopied, phone.disconnect())
            assertEquals(Link.None, phone.box.files.link())
            assertEquals(expected, units(phone.text))
            remote.before = { null }
        }
    }

    @Test
    fun aMissingCloudFileLeavesTheCheckedPhoneCopy() = runBlocking {
        val phone = Phone().apply { connect() }
        remote.files.clear()
        assertEquals(Disconnect.Done, phone.disconnect())
        assertEquals(null, phone.store.opened().session)
    }

    @Test
    fun disconnectHoldsAnOwedEraseUntilRelaunchSendsItWithoutSignIn() = runBlocking {
        val phone = Phone().apply { prepare() }
        remote.before = { if (it.url.endsWith("/upload")) HttpReply.Unreached(-1009) else null }
        assertTrue(phone.delete().startsWith("waiting/"))
        assertEquals(Disconnect.Unsent, phone.disconnect())
        assertTrue(phone.box.files.pendingErase(null, null).isNotEmpty())
        assertEquals(0L, OnFile(remote.record!!).epoch)

        remote.before = { null }
        phone.launch()
        phone.status("synced")
        assertEquals(1L, OnFile(remote.record!!).epoch)
        assertEquals(OnFile(phone.text).erasedAt, OnFile(remote.record!!).erasedAt)
        assertEquals("", phone.box.files.pendingErase(null, null))
    }

    @Test
    fun disconnectAsksAboutARefusedEraseAndHoldsATemporaryFailure() = runBlocking {
        for (code in listOf(409, 500)) {
            remote.files.clear()
            val phone = Phone().apply { prepare() }
            remote.before = {
                if (it.url.endsWith("/upload")) said(code, """{"error_summary":"path/insufficient_space/"}""") else null
            }
            phone.delete()
            val question = phone.store.disconnect() as Disconnect.Question
            assertEquals(if (code == 409) "notErased" else "confirm", question.ask.step)
            assertEquals(if (code == 409) Disconnect.Done else Disconnect.Unsent, phone.store.disconnect(question))
            assertEquals(code == 409, phone.box.files.link() == Link.None)
            assertEquals(1L, OnFile(phone.text).epoch)
            remote.before = { null }
        }
    }

    @Test
    fun anotherAccountWithTheSameRowsOpensAfterDisconnect() = runBlocking {
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("first", appText("sample-record.json").encodeToByteArray())
        val phone = Phone()
        val welcome = onMain { FirstRunModel(phone.store) }
        waitUntil("welcome") { welcome.state is FirstRun.Welcome }
        phone.signIn()
        phone.status("synced")
        waitUntil("opened") { welcome.state == FirstRun.Done }
        assertFalse(phone.store.firstRunUnderWay())
        assertEquals(Disconnect.Done, phone.disconnect())
        phone.signIn(GRANT.replace(ACCOUNT, "other"))
        phone.status("synced")
        assertEquals("other", (phone.box.files.link() as Link.Connected).account)
    }

    @Test
    fun aPhoneThatNeverFinishedConnectingMayJoinItsOwnFilledRecord() = runBlocking {
        val phone = Phone()
        assertEquals(SaveResult.Saved, phone.store.create())
        phone.save(EngineEdit.LpaUnit("mg/L"))
        remote.before = { HttpReply.Unreached(-1009) }
        phone.signIn()
        phone.status("problem")
        assertEquals(Disconnect.NothingCopied, phone.disconnect())
        remote.before = { null }
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("own", appText("sample-record.json").encodeToByteArray())
        phone.signIn()
        phone.status("synced")
        assertEquals(ACCOUNT, (phone.box.files.link() as Link.Connected).account)
    }

    @Test
    fun aDifferentFilledRecordAfterDisconnectLeavesBothCopiesAlone() = runBlocking {
        val phone = Phone().apply { connect() }
        phone.save(EngineEdit.LpaUnit("mg/L"))
        assertEquals(Disconnect.Done, phone.disconnect())
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("other", appText("sample-record.json").encodeToByteArray())
        val epoch = phone.store.opened().seen.epoch
        phone.store.remind(ReminderEvent.TappedOn(1))
        phone.store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
        phone.store.remind(ReminderEvent.Incompatible(null))
        assertEquals(ReminderMode.Paused(epoch), phone.store.reminders!!.view.value.mode)
        val before = phone.text
        val writes = phone.disk.recordsWritten
        val uploads = remote.sent.count { it.url.endsWith("/upload") }
        val cloud = remote.record
        phone.signIn(GRANT.replace(ACCOUNT, "other"))
        val message = withTimeout(30_000) { phone.store.connectionRefused.first() }
        assertEquals(writes, phone.disk.recordsWritten)
        assertEquals(uploads, remote.sent.count { it.url.endsWith("/upload") })
        assertTrue(message.endsWith("then delete this app and install it again."))
        assertTrue(before == phone.text && cloud == remote.record)
        assertEquals(Link.None, phone.box.files.link())
        assertEquals(ReminderMode.On(epoch), phone.store.reminders!!.view.value.mode)
    }

    @Test
    fun aLaunchDraftSavesIntoTheReopenedSession() = runBlocking {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            val asked = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            remote.before = { asked.complete(Unit); release.await(); null }
            phone.launch()
            asked.await()
            val draft = phone.store.opened().seen
            assertEquals(null, draft.session)
            release.complete(Unit)
            phone.status("synced")
            assertEquals(SaveResult.Saved, phone.store.confirm(draft))
            assertEquals(SaveResult.Saved, phone.store.save(EngineEdit.LpaUnit("mg/L"), draft))
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            assertTrue("mg/L" in remote.record!!)
        }
    }

    @Test
    fun anUndrawableCloudOpenGetsANewSessionOnResume() = runBlocking {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            phone.launch("""
                ;(() => {
                  const screen = HealthEngine.screenJson;
                  let calls = 0;
                  HealthEngine.screenJson = (...args) => {
                    if (++calls === 2) throw Error();
                    return screen(...args);
                  };
                })();
            """)
            phone.store.state.first { it is StoreState.Closed }
            val asked = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            remote.before = { asked.complete(Unit); release.await(); null }
            phone.store.resume()
            asked.await()
            assertEquals(null, phone.store.opened().session)
            release.complete(Unit)
            phone.status("synced")
            assertTrue(phone.store.opened().session != null)
        }
    }

    @Test fun leaveFailedRecoveryUS83AC55() = runBlocking {
        val phone = Phone()
        val welcome = onMain { FirstRunModel(phone.store) }
        waitUntil("welcome") { welcome.state is FirstRun.Welcome }
        remote.before = { HttpReply.Unreached(-1009) }
        phone.signIn()
        phone.problem("unreachable")
        val calls = remote.sent.size
        remote.before = { null }
        val ask = phone.store.leaveRecovery() as Disconnect.Question
        assertEquals(Disconnect.NothingCopied, phone.store.leaveRecovery(ask))
        phone.status("onPhone")
        assertTrue(welcome.state is FirstRun.Welcome)
        assertEquals(Link.None, phone.box.files.link())
        assertEquals(RecordResult.Absent, phone.box.file.read())
        assertEquals(0, phone.disk.recordsWritten)
        assertEquals(calls, remote.sent.size)
    }

    @Test fun recoveryProtectsThePhoneUS83AC55() = runBlocking {
        remote.before = { HttpReply.Unreached(-1009) }
        for (step in listOf("pending", "erase", "damaged", "unreadable")) {
            val phone = Phone()
            phone.status("onPhone")
            phone.signIn()
            phone.problem("unreachable")
            val ask = phone.store.leaveRecovery() as Disconnect.Question
            val file = phone.box.file
            val record = File(phone.stage.folder, "health-roadmap.json")
            when (step) {
                "pending" -> phone.box.files.pending("set")
                "erase" -> assertTrue(file.keep(SyncFile.COUNTED, "?"))
                "damaged" -> record.writeBytes(byteArrayOf(-1))
                "unreadable" -> assertTrue(record.mkdir())
            }
            val result = phone.store.leaveRecovery(ask)
            if (step == "damaged" || step == "unreadable") assertTrue(result is Disconnect.Protected)
            else assertEquals(Disconnect.Failed, result)
            assertTrue(phone.box.files.link() is Link.Connected)
            assertEquals(0, phone.disk.recordsWritten)
        }
    }

    @Test fun anUncertainEraseBlocksRecoveryDisconnectUS83AC55() = runBlocking {
        remote.before = { HttpReply.Unreached(-1009) }
        val phone = Phone()
        phone.status("onPhone")
        phone.signIn()
        phone.problem("unreachable")
        phone.launch(";HealthEngine.cloudEraseHeld = async () => 'unknown';")
        phone.problem("unreachable")
        val ask = phone.store.leaveRecovery() as Disconnect.Question
        assertEquals(Disconnect.Failed, phone.store.leaveRecovery(ask))
        assertTrue(phone.box.files.link() is Link.Connected)
    }

    @Test fun aStopAfterHistoryStillChecksTheRecordUS83AC56() = runBlocking {
        val phone = Phone().apply { connect() }
        phone.save(EngineEdit.LpaUnit("mg/L"))
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        assertTrue(phone.box.file.keep(SyncFile.FIRST_CONNECT, DROPBOX))
        val before = phone.text
        val other = FakeDropbox.Kept("other", appText("sample-record.json").encodeToByteArray())
        remote.files["/health-roadmap.json"] = other
        phone.launch()
        phone.refused()
        assertTrue(before == phone.text)
        assertTrue(remote.files["/health-roadmap.json"] === other)
    }

    @Test fun historyIsRetriedOnLaunchUS83AC56() = runBlocking {
        val phone = Phone()
        phone.disk.historyFails = true
        phone.connect()
        assertEquals(RecordResult.Absent, phone.box.file.read(SyncFile.HISTORY))
        assertTrue((phone.box.files.link() as Link.Connected).firstConnect)
        assertEquals(Disconnect.Failed, phone.disconnect())
        assertTrue((phone.box.files.link() as Link.Connected).firstConnect)
        phone.disk.historyFails = false
        phone.launch()
        phone.status("synced")
        assertEquals(DROPBOX, (phone.box.file.read(SyncFile.HISTORY) as RecordResult.Record).text)
        assertFalse((phone.box.files.link() as Link.Connected).firstConnect)
    }

    @Test
    fun welcomeOpensTheOtherPhonesRecordWithoutStartingANewOne() = runBlocking {
        val first = Phone().apply { connect() }
        val expected = first.switch()
        first.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        val second = Phone()
        val welcome = onMain { FirstRunModel(second.store) }
        waitUntil("welcome") { welcome.state is FirstRun.Welcome }
        second.status("onPhone")
        second.signIn()
        second.status("synced")
        waitUntil("questions") { welcome.state is FirstRun.Asking }
        assertEquals(expected, second.store.opened().seen.units)
        assertTrue(second.store.firstRunUnderWay())
        val next = first.switch()
        first.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        second.store.syncNow()
        withTimeout(30_000) {
            second.store.state.first { (it as? StoreState.Open)?.record?.seen?.units == next }
        }
        assertEquals(next, units(second.text))
    }

    @Test
    fun welcomeAsksAgainForAnErasedRecord() = runBlocking {
        val first = Phone().apply { connect() }
        first.delete()
        val phone = Phone()
        val welcome = onMain { FirstRunModel(phone.store) }
        waitUntil("welcome") { welcome.state is FirstRun.Welcome }
        phone.signIn()
        phone.status("synced")
        waitUntil("questions") { welcome.state is FirstRun.Asking }
        assertEquals(1L, phone.store.opened().seen.epoch)
    }

    @Test
    fun startingHereLeavesTheBrowserAttempt() = runBlocking {
        val phone = Phone()
        val late = back(phone.store.beginSignIn(DROPBOX)!!, "code=late")
        assertTrue(phone.store.beginFirstRun())
        assertFalse(phone.box.signIn.returned(late))
        assertEquals(Link.None, phone.box.files.link())
    }

    @Test
    fun aHeldLiftAllowsTypingAndRefusesEraseUntilTheNewSessionTakesOver() = runBlocking {
        withTimeout(60_000) {
            val phone = Phone()
            assertEquals(SaveResult.Saved, phone.store.create())
            val draft = phone.store.opened().seen
            val asked = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            // US-83 AC56: the edit makes the first open land and a second begin. History is there before that one ends.
            var joined = false
            remote.before = {
                asked.complete(Unit)
                release.await()
                val file = phone.box.file
                if (phone.store.latestSync?.answer?.status == "connecting" && file.read(SyncFile.HISTORY) is RecordResult.Record &&
                    file.read(SyncFile.FIRST_CONNECT) == RecordResult.Absent
                ) joined = true
                null
            }
            phone.signIn()
            asked.await()
            val expected = phone.switch()
            val before = phone.text
            phone.erase(CloudErase.Unreachable)
            assertTrue(before == phone.text)
            release.complete(Unit)
            phone.status("synced")
            assertTrue(joined)
            assertEquals(expected, units(remote.record!!))
            assertTrue(phone.store.confirm(draft) is SaveResult.Refused)
            assertTrue(phone.store.opened().session != null)
            assertEquals(DROPBOX, (phone.box.file.read(SyncFile.HISTORY) as RecordResult.Record).text)
            assertTrue(phone.delete().startsWith("done/"))
            assertEquals(1L, OnFile(phone.text).epoch)
        }
    }

    @Test
    fun aRestartAtEachRequestOfTheFirstLiftStillSendsTheRecord() = runBlocking {
        withTimeout(120_000) {
            for (stop in 1..4) {
                remote.files.clear()
                val phone = Phone()
                assertEquals(SaveResult.Saved, phone.store.create())
                phone.save(EngineEdit.LpaUnit("mg/L"))
                val stopped = CompletableDeferred<Unit>()
                var calls = 0
                remote.before = {
                    if (++calls == stop) {
                        stopped.complete(Unit)
                        awaitCancellation()
                    }
                    null
                }
                phone.signIn()
                stopped.await()
                assertTrue((phone.box.files.link() as Link.Connected).firstConnect)
                remote.before = { null }
                phone.launch()
                phone.status("synced")
                assertFalse((phone.box.files.link() as Link.Connected).firstConnect)
                assertTrue("mg/L" in remote.record!!)
            }
        }
    }

    @Test fun eraseHereAndOnAnotherPhoneEndLiveAccessUS83AC22() = runBlocking {
        withTimeout(60_000) {
            val grants = setOf(Metric.steps)
            fun phone() = Phone(FakeLiveReader(Readings(emptyMap()), grants))
            val here = phone()
            val other = phone()
            here.connect()
            assertEquals(SaveResult.Saved, other.store.create())
            for (phone in listOf(here, other)) {
                phone.consent.agreeLabs()
                assertTrue(checkNotNull(phone.live).connect { true })
                assertEquals(grants, checkNotNull(phone.reader).request(grants))
            }
            other.erase(EraseOutcome.Deleted)
            assertFalse(other.consent.labsAgreed())
            assertFalse(checkNotNull(other.live).connected())
            assertEquals(1L, checkNotNull(other.live).revision)
            assertTrue(checkNotNull(other.reader).allowed.isEmpty())
            assertTrue(checkNotNull(here.live).connected())
            val epoch = other.store.opened().seen.epoch
            assertTrue(epoch > here.store.opened().seen.epoch)
            val erased = FakeDropbox.Kept("erased", other.text.encodeToByteArray())
            synchronized(remote) { remote.files["/health-roadmap.json"] = erased }
            here.store.resume()
            here.store.state.first { (it as? StoreState.Open)?.record?.seen?.epoch == epoch }
            assertFalse(here.consent.labsAgreed())
            assertFalse(checkNotNull(here.live).connected())
            assertEquals(1L, checkNotNull(here.live).revision)
            assertTrue(checkNotNull(here.reader).allowed.isEmpty())
        }
    }

    private fun missingStep(event: String) = """
        ;(() => {
          const step = HealthEngine.cloudStepJson;
          HealthEngine.cloudStepJson = request => {
            const ask = JSON.parse(request);
            if (ask.ask === 'connection' && ask.event.type === '$event') return undefined;
            return step(request);
          };
        })();
    """

    @Test fun missingEditedKeepsThePhoneAnswerUS83AC5() = runBlocking {
        val phone = Phone(extra = missingStep("edited")).apply { connect() }
        remote.before = { HttpReply.Unreached(-1009) }
        assertEquals(phone.switch(), units(phone.text))
        phone.disk.failAfterRename = true
        val seen = phone.store.opened().seen
        val next = if (seen.units == "si") "conventional" else "si"
        assertEquals(SaveResult.NotConfirmed, phone.store.save(EngineEdit.Units(next), seen))
        assertEquals(next, units(phone.text))
    }

    @Test fun createAfterFailedOpenWithMissingEditedUS83AC5() = runBlocking {
        val phone = Phone(extra = missingStep("edited"))
        phone.status("onPhone")
        remote.before = { HttpReply.Unreached(-1009) }
        phone.signIn()
        phone.problem("unreachable")
        assertEquals(SaveResult.Saved, phone.store.create())
        assertTrue(phone.box.files.pending("get") > 0)
        remote.before = { null }
        phone.store.syncNow()
        phone.status("synced")
        assertEquals(units(phone.text), units(checkNotNull(remote.record)))
    }

    @Test fun missingEditedDuringReopenUS83AC6() = runBlocking {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            val asked = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            remote.before = { asked.complete(Unit); release.await(); null }
            phone.launch(missingStep("edited"))
            val next = try {
                asked.await()
                phone.switch().also { phone.problem("unreachable") }
            } finally {
                release.complete(Unit)
            }
            phone.store.syncNow()
            phone.status("synced")
            assertEquals(next, units(phone.text))
            assertEquals(next, units(checkNotNull(remote.record)))
        }
    }

    @Test fun keepUnitsWithMissingEditedUS83AC6() = runBlocking {
        val phone = Phone(extra = missingStep("edited")).apply { connect() }
        remote.before = { HttpReply.Unreached(-1009) }
        val next = if (phone.store.opened().seen.units == "si") "conventional" else "si"
        phone.store.keepUnits(next)
        assertEquals(next, units(phone.text))
        assertTrue(phone.store.latestSync?.answer?.status in listOf("saving", "problem"))
    }

    private fun retryMissingStep(retry: suspend Phone.() -> Unit) = runBlocking<Unit> {
        val phone = Phone(extra = missingStep("edited")).apply { connect() }
        remote.before = { HttpReply.Unreached(-1009) }
        val seen = phone.store.opened().seen
        val next = if (seen.units == "si") "conventional" else "si"
        assertEquals(SaveResult.Saved, phone.store.save(EngineEdit.Units(next), seen))
        assertTrue(phone.box.files.pending("get") > 0)
        assertTrue(phone.store.latestSync?.answer?.status in listOf("saving", "problem"))
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        phone.problem("unreachable")
        remote.before = { null }
        phone.retry()
        phone.status("synced")
        assertEquals(next, units(checkNotNull(remote.record)))
        assertEquals(0, phone.box.files.pending("get"))
    }

    @Test fun laterEditAfterMissingStepUS83AC6() = retryMissingStep { save(EngineEdit.LpaUnit("mg/L")) }
    @Test fun foregroundAfterMissingStepUS83AC6() = retryMissingStep { store.resume() }
    @Test fun syncNowAfterMissingStepUS83AC6() = retryMissingStep { store.syncNow() }

    @Test fun missingDisconnectEndAfterUnlinkUS83AC6() = runBlocking {
        val phone = Phone(extra = missingStep("disconnectEnded")).apply { connect() }
        assertEquals(Disconnect.Done, phone.disconnect())
        assertEquals(Link.None, phone.box.files.link())
        phone.status("onPhone")
        assertNull(phone.store.opened().session)
        assertEquals(phone.switch(), units(phone.text))
    }

    @Test fun anUnlinkedPhoneIsDisconnectedWhenItsCleanUpFailsUS83AC6() = runBlocking {
        val phone = Phone().apply { connect() }
        File(phone.stage.folder, ".inbox.json.tmp").writeText("{}")
        val stuck = File(phone.stage.folder, ".inbox-off.tmp").apply { assertTrue(mkdir()) }
        assertEquals(Disconnect.Done, phone.disconnect())
        assertEquals(Link.None, phone.box.files.link())
        phone.status("onPhone")
        assertTrue(stuck.exists())
    }

    private suspend fun linkedWeight(extra: String): Pair<Phone, com.drstanfield.healthroadmap.health.Removal> {
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("seed", StoreStage.sample.encodeToByteArray())
        val phone = Phone(extra = extra).apply { connect() }
        val record = phone.store.opened()
        val page = checkNotNull(phone.store.reader(record).measure(record.health.screen.myData.rows.first { it.metric == "weight" }))
        return phone to page.removals.values.first()
    }

    private fun removeAnswers(answer: String) = """
        ;(() => {
          const remove = HealthEngine.removeValueJson;
          HealthEngine.removeValueJson = request => {
            if (JSON.parse(request).kind !== 'remove') return remove(request);
            $answer
          };
        })();
    """

    @Test fun anUnreadableLinkedRemovalIsNotConfirmedUS83AC5() = runBlocking {
        val (phone, removal) = linkedWeight(removeAnswers("remove(request); return '{';"))
        val before = phone.text
        assertEquals(SaveResult.NotConfirmed, phone.store.remove(removal))
        assertNotEquals(before, phone.text)
    }

    @Test fun aRefusedLinkedRemovalIsNotSavedUS83AC5() = runBlocking {
        val (phone, removal) = linkedWeight("")
        val before = phone.text
        phone.disk.isFull = true
        assertTrue(phone.store.remove(removal) is SaveResult.NotSaved)
        assertEquals(before, phone.text)
    }

    @Test fun unreadableLinkedAnswerUS83AC5() = runBlocking {
        val phone = Phone(extra = """
            ;(() => {
              const edit = HealthEngine.cloudEdit;
              HealthEngine.cloudEdit = (...args) => {
                edit(...args);
                return '{';
              };
            })();
        """).apply { connect() }
        remote.before = { HttpReply.Unreached(-1009) }
        val seen = phone.store.opened().seen
        val next = if (seen.units == "si") "conventional" else "si"
        assertEquals(SaveResult.NotConfirmed, phone.store.save(EngineEdit.Units(next), seen))
        assertEquals(next, units(phone.text))
        assertTrue(phone.store.latestSync?.answer?.status in listOf("saving", "problem"))
    }

    @Test fun doubtfulCloudEditUS83AC20() = runBlocking {
        val phone = Phone().apply { connect() }
        val seen = phone.store.opened().seen
        phone.disk.failAfterRename = true
        val unit = if (seen.units == "si") "conventional" else "si"
        assertEquals(SaveResult.NotConfirmed, phone.store.save(EngineEdit.Units(unit), seen))
    }

    @Test fun anUnreadableEraseCountCancelsTheAlarmUS83AC9() = runBlocking {
        val phone = Phone().apply { connect() }
        val epoch = phone.store.opened().seen.epoch
        phone.store.remind(ReminderEvent.TappedOn(1))
        phone.store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
        assertEquals("replace", phone.alarms.last())
        assertTrue(phone.box.file.keep(SyncFile.COUNTED, "?"))
        phone.alarms.clear()
        phone.store.remind()
        assertEquals(listOf("cancel"), phone.alarms)
        assertEquals(ReminderMode.On(epoch), checkNotNull(phone.store.reminders).view.value.mode)
    }

    @Test fun onlyAReadOrDisconnectResumesCloudRemindersUS83AC9() = runBlocking {
        val phone = Phone().apply { connect() }
        val store = phone.store
        val seen = store.opened().seen
        val session = checkNotNull(seen.session).toInt()
        val reminders = checkNotNull(store.reminders)
        store.remind(ReminderEvent.TappedOn(1))
        store.remind(ReminderEvent.Asked(1, true, null, seen.epoch, null))
        fun pause() = phone.connection.notify("failed", """{"kind":"too-new","detail":"test"}""", session)
        pause()
        phone.connection.notify("synced", "read", session + 1)
        phone.connection.notify("synced", "", session)
        store.remind()
        assertEquals(ReminderMode.Paused(seen.epoch), reminders.view.value.mode)
        phone.connection.notify("synced", "read", session)
        store.remind()
        assertEquals(ReminderMode.On(seen.epoch), reminders.view.value.mode)
        pause()
        store.remind()
        assertEquals(ReminderMode.Paused(seen.epoch), reminders.view.value.mode)
        assertEquals(Disconnect.Done, phone.disconnect())
        store.remind()
        assertEquals(ReminderMode.On(seen.epoch), reminders.view.value.mode)
    }

    @Test fun launchReleasesASavedPauseWithoutAProviderUS83AC9() = runBlocking {
        val phone = Phone().apply { connect() }
        val epoch = phone.store.opened().seen.epoch
        phone.store.remind(ReminderEvent.TappedOn(1))
        phone.store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
        phone.store.remind(ReminderEvent.Incompatible(null))
        assertEquals(ReminderMode.Paused(epoch), phone.store.reminders!!.view.value.mode)
        assertTrue(phone.box.file.drop(SyncFile.PROVIDER))
        phone.launch()
        phone.store.firstRunUnderWay()
        assertEquals(ReminderMode.On(epoch), phone.store.reminders!!.view.value.mode)
    }

    @Test fun newerCloudPausesOnRefreshAndOpenUS83AC9() = runBlocking {
        val phone = Phone().apply { connect() }
        val epoch = phone.store.opened().seen.epoch
        phone.store.remind(ReminderEvent.TappedOn(1))
        phone.store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
        val path = "/health-roadmap.json"
        val record = Json.parseToJsonElement(phone.text).jsonObject
        fun newer(count: JsonPrimitive) {
            val meta = JsonObject(record.getValue("meta").jsonObject + ("eraseEpoch" to count))
            val text = JsonObject(record + mapOf("schemaVersion" to JsonPrimitive(999), "meta" to meta))
            remote.files[path] = FakeDropbox.Kept(if (count.isString) "first" else "second", text.toString().encodeToByteArray())
        }
        newer(JsonPrimitive("unknown"))
        phone.store.syncNow()
        phone.problem("too-new")
        phone.store.remind(restore = true)
        assertEquals(ReminderMode.Paused(epoch), phone.store.reminders!!.view.value.mode)
        newer(JsonPrimitive(epoch + 1))
        phone.launch()
        phone.problem("too-new")
        phone.store.remind()
        assertEquals(ReminderMode.Paused(null), phone.store.reminders!!.view.value.mode)
    }

    @Test
    fun remindersStayOnThroughAnEditHereAndOneFromAnotherPhone() = runBlocking {
        withTimeout(60_000) {
            val phone = Phone().apply { connect() }
            val epoch = phone.store.opened().seen.epoch
            phone.store.remind(ReminderEvent.TappedOn(1))
            phone.store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
            phone.alarms.clear()
            phone.switch()
            assertFalse("cancel" in phone.alarms)
            assertTrue("replace" in phone.alarms)
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            phone.status("synced")
            val expected = Phone().run { connect(); switch().also { host.call(EngineDoor.CLOUD_FLUSH, emptyList()); status("synced") } }
            phone.alarms.clear()
            phone.store.resume()
            phone.store.state.first { (it as? StoreState.Open)?.record?.seen?.units == expected }
            phone.store.remind()
            assertFalse("cancel" in phone.alarms)
            assertTrue("replace" in phone.alarms)
        }
    }

    @Test
    fun aRefreshQueuedInsideASaveCannotDrawOverThatSave() = runBlocking {
        val first = Phone().apply { connect() }
        val second = Phone().apply { connect() }
        val expected = first.switch()
        first.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        first.status("synced")
        val seen = second.store.opened().seen
        val result = second.store.save(seen) {
            second.host.call(EngineDoor.CLOUD_REFRESH, emptyList())
            Result.success(EngineEdit.LpaUnit("mg/L"))
        }
        assertEquals(SaveResult.Saved, result)
        second.store.firstRunUnderWay()
        val shown = second.store.opened().seen
        assertEquals(expected, shown.units)
        assertEquals("mg/L", shown.lpaUnit)
    }

    @Test
    fun twoOfflineEditsAndALostUploadAnswerSurviveRelaunch() = runBlocking {
        val first = Phone().apply { connect() }
        val second = Phone().apply { connect() }
        remote.before = { HttpReply.Unreached(-1009) }
        val expected = first.switch()
        second.save(EngineEdit.LpaUnit("mg/L"))
        for (phone in phones) {
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            phone.problem("unreachable")
            assertTrue(phone.box.files.pending("get") > 0)
        }
        val lost = CompletableDeferred<Unit>()
        remote.before = { request ->
            if (request.url.endsWith("/upload") && lost.complete(Unit)) {
                synchronized(remote) { remote.answer(request) }
                HttpReply.Unreached(-1005)
            } else null
        }
        first.launch()
        withTimeout(30_000) { lost.await() }
        first.problem("unreachable")
        for (phone in listOf(second, first, second)) {
            phone.launch()
            phone.status("synced")
        }
        assertTrue(lost.isCompleted)
        for (record in listOf(remote.record!!, first.text, second.text)) {
            assertEquals(expected, units(record))
            assertEquals("mg/L", Json.parseToJsonElement(record).jsonObject.getValue("profile").jsonObject.getValue("lpaUnit").jsonPrimitive.content)
        }
    }

    @Test
    fun fullThenSignedOutKeepsBothTheMarkAndThePhoneEdit() = runBlocking {
        val phone = Phone().apply { connect() }
        remote.before = { if (it.url.endsWith("/upload")) said(409, """{"error_summary":"path/insufficient_space/"}""") else null }
        val expected = phone.switch()
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        phone.problem("storage-full")
        assertEquals(expected, units(phone.text))
        phone.endGrant()
        remote.before = { said(401) }
        phone.launch()
        phone.problem("sign-in")
        phone.save(EngineEdit.LpaUnit("mg/L"))
        assertTrue(phone.box.files.pending("get") > 0)
        remote.before = { null }
        phone.store.resume()
        phone.status("synced")
        assertEquals(expected, units(remote.record!!))
        assertTrue("mg/L" in remote.record!!)
    }

    @Test
    fun anEraseCancelsTheBrowserAndAnErasedRecordCannotJoinAnother() = runBlocking {
        val first = Phone().apply { connect() }
        first.save(EngineEdit.LpaUnit("mg/L"))
        first.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        first.status("synced")
        val second = Phone()
        assertEquals(SaveResult.Saved, second.store.create())
        val late = back(second.store.beginSignIn(DROPBOX)!!, "code=late")
        second.erase(EraseOutcome.Deleted)
        assertFalse(second.box.signIn.returned(late))
        val before = second.text
        val kept = remote.record
        second.signIn()
        second.refused()
        assertEquals(Link.None, second.box.files.link())
        assertTrue(before == second.text && kept == remote.record)
        first.signIn(GRANT.replace(ACCOUNT, "other"))
        first.refused()
        assertEquals(ACCOUNT, (first.box.files.link() as Link.Connected).account)
        assertTrue(kept == remote.record)
    }

    private suspend fun Phone.delete(): String {
        val result = (store.erases() as Erase.Finished).outcome as CloudErase
        store.seenIt()
        return result.words { it }
    }

    private suspend fun Phone.prepare() {
        connect()
        val book = StoredChats(store)
        assertTrue(book.record(0, Question("question"), ChatReply.Done("answer", false, null), ""))
        val epoch = store.opened().seen.epoch
        store.remind(ReminderEvent.TappedOn(1))
        store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
        assertTrue(box.file.reminders() != null)
        assertTrue(box.file.keepUnitChoices("""{"test":"choice"}"""))
        consent.agreeLabs()
        box.file.inbox.save("[]")
        box.file.inbox.oweOff()
        File(stage.folder, ".inbox.json.tmp").writeText("part")
        File(box.file.inbox.cache.apply { mkdirs() }, "page").writeText("part")
        assertTrue(exports.mkdirs())
        java.io.File(exports, "copy").writeText("copy")
        alarms.clear()
    }

    private suspend fun Phone.cleared() {
        assertTrue(StoredChats(store).list(store.eraser.generation.value)!!.isEmpty())
        assertEquals(null, box.file.reminders())
        assertFalse(consent.labsAgreed())
        assertTrue("cancel" in alarms)
        assertTrue(store.firstRunUnderWay())
        assertEquals("{}", box.file.unitChoices())
        assertFalse(exports.exists())
        assertEquals(null, box.file.inbox.load())
        assertFalse(box.file.inbox.owesOff())
        assertFalse(File(stage.folder, ".inbox.json.tmp").exists())
        assertFalse(box.file.inbox.cache.exists())
        assertEquals(1L, store.opened().seen.epoch)
    }

    @Test fun connectedEraseEndsAccessOnBothPhonesOnceUS83AC22() = runBlocking {
        withTimeout(90_000) {
            val grants = setOf(Metric.steps)
            suspend fun connected(): Phone {
                val reader = FakeLiveReader(Readings(emptyMap()), grants)
                val phone = Phone(reader)
                phone.prepare()
                assertTrue(phone.consent.labsAgreed())
                assertTrue(checkNotNull(phone.live).connect { true })
                assertEquals(grants, reader.request(grants))
                return phone
            }
            val first = connected()
            val second = connected()
            assertEquals("done/true/erased", first.delete())
            first.cleared()
            assertTrue(checkNotNull(second.live).connected())
            assertTrue(second.consent.labsAgreed())
            second.store.syncNow()
            second.store.state.first { (it as? StoreState.Open)?.record?.seen?.epoch == 1L }
            second.cleared()
            for (phone in listOf(first, second)) {
                val live = checkNotNull(phone.live)
                assertFalse(live.connected())
                assertTrue(checkNotNull(phone.reader).allowed.isEmpty())
                assertEquals(1L, live.revision)
                assertEquals(1L, phone.store.eraseCount)
            }
        }
    }

    @Test fun failedLiveClearStaysOwedUntilRestartUS83AC22() = runBlocking {
        val reader = FakeLiveReader(Readings(emptyMap()), setOf(Metric.steps))
        val phone = Phone(reader).apply { prepare() }
        reader.request(setOf(Metric.steps))
        assertTrue(phone.mark.mkdir())
        val held = java.io.File(phone.mark, "held")
        assertTrue(held.createNewFile())
        assertEquals("incomplete/erase", phone.delete())
        assertTrue(phone.box.file.checking())
        assertFalse(phone.consent.labsAgreed())
        assertEquals(null, phone.box.file.reminders())
        assertTrue(reader.allowed.isNotEmpty())
        assertTrue(held.delete())
        phone.launch()
        phone.status("synced")
        assertFalse(phone.box.file.checking())
        assertFalse(phone.mark.exists())
        assertTrue(reader.allowed.isEmpty())
    }

    /** US-83 AC58 */
    @Test fun deleteEmptiesTheDailySummariesLast() = runBlocking {
        val path = "/apple-health.json"
        fun days() = Json.parseToJsonElement(remote.files.getValue(path).bytes.decodeToString()).jsonObject.getValue("days").jsonObject
        for (reached in listOf(true, false)) {
            val optIn = buildJsonObject {
                put("status", "active"); put("token", "test-token-good"); put("email", "person@example.com")
                put("provider", "dropbox"); put("updatedAt", "2026-09-01T00:00:00.000Z"); put("deviceId", "other")
            }
            val record = JsonObject(Json.parseToJsonElement(StoreStage.sample).jsonObject + ("reminderOptIn" to optIn))
            remote.files.clear()
            remote.files["/health-roadmap.json"] = FakeDropbox.Kept("seed", record.toString().encodeToByteArray())
            remote.files[path] = FakeDropbox.Kept("seed", """{"schemaVersion":1,"meta":{"lamport":1,"eraseEpoch":0,"erasedAt":null},"sharing":{"on":true,"generation":1,"floor":0,"writer":"iphone","from":null},"days":{"2026-10-20":{"steps":100,"g":1,"w":"iphone","n":1,"at":"2026-10-20T00:00:00Z"}}}""".encodeToByteArray())
            val order = java.util.Collections.synchronizedList(mutableListOf<String>())
            remote.before = {
                when {
                    "/reminders-v2/" in it.url -> said(200).also { order += "email" }
                    it.headers.values.any { value -> path in value } -> {
                        order += if (phones.last().box.file.counted()?.epoch == 1L) "days after the phone" else "days before the phone"
                        if (reached) null else HttpReply.Unreached(-1009)
                    }
                    else -> null
                }
            }
            val phone = Phone().apply { connect() }
            val words = phone.delete()
            assertEquals(listOf("email", "days after the phone"), order.distinct())
            assertEquals(reached, days().isEmpty())
            assertEquals(words, !reached, "may not have been deleted" in words)
            assertTrue(words, words.startsWith("done/true/erased"))
            assertEquals(1L, OnFile(remote.record!!).epoch)
            phone.host.close()
        }
    }

    /** US-83 AC6, US-25 AC16c */
    @Test fun deleteStopsTheEmailRemindersOrSaysHowTo() = runBlocking {
        fun row(token: String) = buildJsonObject {
            put("status", "active"); put("token", token); put("email", "person@example.com")
            put("provider", "dropbox"); put("updatedAt", "2026-09-01T00:00:00.000Z"); put("deviceId", "other")
        }
        val one = listOf("test token+good")
        val rows = listOf(
            Triple(one, said(200), ""), Triple(one, said(503), " emailReminder"), Triple(one, HttpReply.Unreached(-1009), " emailReminder"),
            Triple(List(9) { "test-token-$it" }, said(200), " emailReminder"),
        )
        for ((tokens, reply, line) in rows) {
            val asked = java.util.Collections.synchronizedList(mutableListOf<HttpRequest>())
            var clear = true
            remote.before = {
                if ("/reminders-v2/" in it.url) {
                    asked += it
                    // The phone is clear before the address answers.
                    if (withTimeoutOrNull(8_000) { while (phones.last().box.file.counted()?.epoch != 1L) delay(10) } == null) clear = false
                    reply
                } else null
            }
            val optIn = JsonObject(row(tokens.first()) + ("tokens" to JsonArray(tokens.drop(1).map(::row))))
            val record = JsonObject(Json.parseToJsonElement(StoreStage.sample).jsonObject + ("reminderOptIn" to optIn))
            remote.files.clear()
            remote.files["/health-roadmap.json"] = FakeDropbox.Kept("seed", record.toString().encodeToByteArray())
            val phone = Phone().apply { connect() }
            assertEquals(0, asked.size)
            assertEquals("${tokens.size} $reply", "done/true/erased$line", phone.delete())
            assertTrue(clear)
            assertEquals(minOf(tokens.size, 8), asked.size)
            assertTrue(asked.all { it.method == "POST" && it.body!!.isEmpty() })
            if (tokens == one) assertEquals("https://health-tool-edu.fly.dev/reminders-v2/unsubscribe?token=test+token%2Bgood", asked.single().url)
            assertEquals(1L, OnFile(remote.record!!).epoch)
            // An open phone would send its erase into the next row's record.
            phone.host.close()
        }
    }

    @Test fun deleteClearsBothPhonesAndOneThatWasClosed() = runBlocking {
        withTimeout(90_000) {
            val first = Phone().apply { prepare() }
            val second = Phone().apply { prepare() }
            val closed = Phone().apply { prepare(); host.call(EngineDoor.CLOUD_CLOSE, listOf(false)) }
            val draft = second.store.opened().seen
            assertEquals("done/true/erased", first.delete())
            first.cleared()
            assertEquals(1L, OnFile(remote.record!!).epoch)
            assertEquals(OnFile(first.text).erasedAt, OnFile(remote.record!!).erasedAt)
            second.store.syncNow()
            second.store.state.first { (it as? StoreState.Open)?.record?.seen?.epoch == 1L }
            second.cleared()
            assertTrue(second.store.confirm(draft) is SaveResult.Refused)
            assertFalse(StoredChats(second.store).record(0, Question("late"), ChatReply.Done("answer", false, null), ""))
            closed.launch()
            closed.status("synced")
            closed.cleared()
        }
    }

    @Test fun aFinishedEraseKeepsSyncing() = runBlocking {
        val phone = Phone().apply { prepare() }
        phone.second.tokens.add("test-token-leftover")
        assertEquals("done/true/erased", phone.delete())
        assertTrue(phone.second.tokens.isEmpty())
        val expected = phone.switch()
        phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        phone.status("synced")
        assertEquals(1L, OnFile(remote.record!!).epoch)
        assertEquals(expected, units(remote.record!!))
    }

    @Test fun anUnreadableCloudLeavesEveryCopyAlone() = runBlocking {
        val phone = Phone().apply { prepare() }
        val before = phone.text
        val cloud = remote.record
        remote.before = { HttpReply.Unreached(-1009) }
        assertEquals("unreachable/erase", phone.delete())
        assertTrue(before == phone.text && cloud == remote.record)
        assertTrue(phone.box.file.reminders() != null)
        assertEquals(1, StoredChats(phone.store).list(phone.store.eraser.generation.value)!!.size)
    }

    @Test fun aRefusedOrUnconfirmedUploadIsOwedOnlyToThisAccount() = runBlocking {
        for (refused in listOf(true, false)) {
            remote.files.clear()
            val phone = Phone().apply { prepare() }
            remote.before = {
                if (!it.url.endsWith("/upload")) null
                else if (refused) said(409, """{"error_summary":"path/insufficient_space/"}""")
                else HttpReply.Unreached(-1009)
            }
            assertTrue(phone.delete().startsWith(if (refused) "refused/" else "waiting/"))
            phone.cleared()
            assertTrue(phone.box.files.pendingErase(null, null).isNotEmpty())
            assertEquals(0L, OnFile(remote.record!!).epoch)
            phone.signIn(GRANT.replace(ACCOUNT, "other"))
            phone.refused()
            assertEquals(ACCOUNT, (phone.box.files.link() as Link.Connected).account)
            remote.before = { null }
            phone.launch()
            phone.status("synced")
            phone.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
            assertEquals(1L, OnFile(remote.record!!).epoch)
            assertEquals("", phone.box.files.pendingErase(null, null))
            phone.host.call(EngineDoor.CLOUD_CLOSE, listOf(false))
        }
    }

    @Test fun aStoppedEraseCanSignInAgainWithoutOpeningTheOldRecord() = runBlocking {
        val phone = Phone().apply { prepare() }
        phone.disk.chatFails = true
        phone.delete()
        phone.endGrant()
        remote.before = { said(401) }
        phone.launch()
        phone.problem("sign-in")
        assertTrue(phone.store.state.value is StoreState.Closed)
        phone.store.seenIt()
        phone.disk.chatFails = false
        remote.before = { null }
        phone.signIn()
        phone.status("synced")
        phone.cleared()
    }

    @Test fun aFailedPhoneChatCanBeRetriedWithoutRestart() = runBlocking {
        val phone = Phone().apply { prepare() }
        phone.disk.chatFails = true
        assertEquals("done/false/erased", phone.delete())
        phone.disk.chatFails = false
        assertEquals("done/true/erased", phone.delete())
        assertTrue(StoredChats(phone.store).list(phone.store.eraser.generation.value)!!.isEmpty())
    }

    @Test fun failedChatWriteWaitsForRestartAndUnreadableWebsiteChatIsNamed() = runBlocking {
        val phone = Phone().apply { prepare() }
        remote.files["/chat-history.json"] = FakeDropbox.Kept("broken", "{".encodeToByteArray())
        phone.disk.chatFails = true
        assertEquals("done/false/unreadable", phone.delete())
        assertEquals(null, StoredChats(phone.store).list(phone.store.eraser.generation.value))
        phone.disk.chatFails = false
        phone.launch()
        phone.status("synced")
        phone.cleared()
    }

    @Test fun noRoomOnEitherSideNamesTheChatThatWent() = runBlocking {
        val phone = Phone().apply { prepare() }
        phone.disk.isFull = true
        remote.before = {
            if (it.url.endsWith("/upload") && it.headers.values.any { value -> "health-roadmap.json" in value })
                said(409, """{"error_summary":"path/insufficient_space/"}""") else null
        }
        assertTrue(phone.delete().endsWith("websiteDeleted"))
        assertEquals(0L, OnFile(phone.text).epoch)
        assertEquals(0L, OnFile(remote.record!!).epoch)
        assertTrue(phone.box.file.reminders() != null)
    }
}
