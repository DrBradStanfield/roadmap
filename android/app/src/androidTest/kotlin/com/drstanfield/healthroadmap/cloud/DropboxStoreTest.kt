package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.healthconnect.FakeLiveReader
import com.drstanfield.healthroadmap.healthconnect.LiveAccess
import com.drstanfield.healthroadmap.healthconnect.Metric
import com.drstanfield.healthroadmap.healthconnect.Readings
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseEvent
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.SyncFile
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.units
import com.drstanfield.healthroadmap.reminders.Delivery
import com.drstanfield.healthroadmap.reminders.Permission
import com.drstanfield.healthroadmap.reminders.ReminderEvent
import com.drstanfield.healthroadmap.reminders.Reminders
import java.time.ZonedDateTime
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.first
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

/** US-83 AC6. Only the store changes the record. */
class DropboxStoreTest {
    private val remote = FakeDropbox()
    private val phones = mutableListOf<Phone>()

    private inner class Phone(val reader: FakeLiveReader? = null) {
        private val alias = "DropboxStoreTest-${phones.size}"
        private val stage = SignInStage(alias)
        val live = reader?.let { LiveAccess(java.io.File(stage.folder, "live"), it) }
        private val file = RecordFile(stage.folder)
        private val http = HttpSender { if (it.url.endsWith("/oauth2/token")) stage.send(it) else remote.send(it) }
        lateinit var host: EngineHost
        lateinit var box: Dropbox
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

        fun launch() {
            if (::host.isInitialized) host.close()
            box = Dropbox(file, http, alias)
            store = RecordStore(box, Reminders(delivery), live) { EngineHost.open(instrumentation.targetContext.assets, it).also { opened -> host = opened } }
        }

        fun leave() {
            if (::host.isInitialized) host.close()
            stage.leave()
        }

        suspend fun signIn(grant: String = GRANT) {
            stage.reply = { said(200, grant) }
            assertTrue(box.signIn.returned(back(store.beginDropbox()!!, "code=made-up")))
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
            phone.erase(EraseOutcome.NotSaved)
            assertTrue(before == phone.text)
            release.complete(Unit)
            phone.status("synced")
            assertEquals(expected, units(remote.record!!))
            assertTrue(phone.store.confirm(draft) is SaveResult.Refused)
            assertTrue(phone.store.opened().session != null)
            assertEquals(DROPBOX, (phone.box.file.read(SyncFile.HISTORY) as RecordResult.Record).text)
            phone.erase(EraseOutcome.NotSaved)
            assertEquals(expected, units(phone.text))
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
                assertTrue(checkNotNull(phone.live).connect { true })
                assertEquals(grants, checkNotNull(phone.reader).request(grants))
            }
            other.erase(EraseOutcome.Deleted)
            assertFalse(checkNotNull(other.live).connected())
            assertTrue(checkNotNull(other.reader).allowed.isEmpty())
            assertTrue(checkNotNull(here.live).connected())
            val epoch = other.store.opened().seen.epoch
            assertTrue(epoch > here.store.opened().seen.epoch)
            val erased = FakeDropbox.Kept("erased", other.text.encodeToByteArray())
            synchronized(remote) { remote.files["/health-roadmap.json"] = erased }
            here.store.resume()
            here.store.state.first { (it as? StoreState.Open)?.record?.seen?.epoch == epoch }
            assertFalse(checkNotNull(here.live).connected())
            assertTrue(checkNotNull(here.reader).allowed.isEmpty())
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
        val late = back(second.store.beginDropbox()!!, "code=late")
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
}
