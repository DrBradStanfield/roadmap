package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.chat.ChatReply
import com.drstanfield.healthroadmap.chat.Question
import com.drstanfield.healthroadmap.chat.StoredChats
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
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
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.SyncFile
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.seenIt
import com.drstanfield.healthroadmap.record.units
import com.drstanfield.healthroadmap.reminders.Delivery
import com.drstanfield.healthroadmap.reminders.Permission
import com.drstanfield.healthroadmap.reminders.ReminderEvent
import com.drstanfield.healthroadmap.reminders.Reminders
import java.time.ZonedDateTime
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    private inner class Phone {
        private val alias = "DropboxStoreTest-${phones.size}"
        private val stage = SignInStage(alias)
        val disk = CountingDisk()
        val exports = java.io.File(stage.folder.parentFile, "exports")
        private val file = RecordFile(stage.folder, disk, exports)
        private val http = HttpSender { if (it.url.endsWith("/oauth2/token")) stage.send(it) else remote.send(it) }
        lateinit var host: EngineHost
        lateinit var box: Dropbox
        lateinit var second: Second
        lateinit var store: RecordStore
        val alarms = mutableListOf<String>()
        private val delivery = object : Delivery {
            override fun permission() = Permission.Allowed
            override fun cancel() { alarms += "cancel" }
            override fun replace(next: ZonedDateTime?) { alarms += "replace" }
            override fun post() { alarms += "post" }
        }
        val text get() = (file.read() as RecordResult.Record).text

        init {
            phones += this
            launch()
        }

        fun launch(extra: String = "") {
            if (::host.isInitialized) host.close()
            box = Dropbox(file, http, alias)
            second = Second(box.files)
            store = RecordStore(CloudProviders(file, http, box.files, box.signIn, second), Reminders(delivery)) { ports ->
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

        suspend fun status(expected: String) = withTimeout(30_000) { store.syncStatus.first { it.status == expected } }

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

    @After
    fun leave() = phones.forEach { it.leave() }

    private suspend fun Phone.disconnect(): Disconnect {
        val question = store.disconnect() as Disconnect.Question
        return store.disconnect(question)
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
        assertEquals(ACCOUNT, (phone.box.file.read(SyncFile.PIN) as RecordResult.Record).text)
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
    fun aFullPhoneCannotDisconnect() = runBlocking {
        val phone = Phone().apply { connect() }
        val other = Phone().apply { connect() }
        other.switch()
        other.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        phone.disk.isFull = true
        assertEquals(Disconnect.Failed, phone.disconnect())
        assertTrue(phone.box.files.link() is Link.Connected)
        phone.disk.isFull = false
        phone.status("synced")
        assertEquals(Disconnect.Done, phone.disconnect())
    }

    @Test
    fun disconnectCopiesDownTheOtherPhonesEditBeforeLeaving() = runBlocking {
        val first = Phone().apply { connect() }
        val second = Phone().apply { connect() }
        val expected = first.switch()
        first.host.call(EngineDoor.CLOUD_FLUSH, emptyList())
        val before = remote.record
        assertEquals(Disconnect.Done, second.disconnect())
        assertTrue(remote.record == before && before != null)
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
            assertEquals(Disconnect.Done, phone.disconnect())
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
    fun aDifferentFilledRecordAfterDisconnectLeavesBothCopiesAlone() = runBlocking {
        val phone = Phone().apply { connect() }
        phone.save(EngineEdit.LpaUnit("mg/L"))
        assertEquals(Disconnect.Done, phone.disconnect())
        remote.files["/health-roadmap.json"] = FakeDropbox.Kept("other", appText("sample-record.json").encodeToByteArray())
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
            remote.before = {
                asked.complete(Unit)
                release.await()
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
        assertTrue(exports.mkdirs())
        java.io.File(exports, "copy").writeText("copy")
        alarms.clear()
    }

    private suspend fun Phone.cleared() {
        assertTrue(StoredChats(store).list(store.eraser.generation.value)!!.isEmpty())
        assertEquals(null, box.file.reminders())
        assertTrue("cancel" in alarms)
        assertTrue(store.firstRunUnderWay())
        assertEquals("{}", box.file.unitChoices())
        assertFalse(exports.exists())
        assertEquals(1L, store.opened().seen.epoch)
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
