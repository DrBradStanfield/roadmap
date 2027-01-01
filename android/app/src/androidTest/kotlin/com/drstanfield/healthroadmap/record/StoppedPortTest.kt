package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.DropboxTokens
import com.drstanfield.healthroadmap.cloud.SavedTokens
import com.drstanfield.healthroadmap.cloud.SealedFiles
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.inboxAnswer
import com.drstanfield.healthroadmap.upload.UploadFiles
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.jsonObject
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC6. The process killed before each step of the cloud's port. A killed process, not a power cut. */
class StoppedPortTest {
    private val context = instrumentation.targetContext
    private val place = StoppedSave(context)

    @After
    fun leave() = place.reset()

    /** Runs `work` once for each step it can stop before, then once whole. Answers how each left the phone. */
    private fun stopAtEveryStep(work: Int, drive: Boolean = false, left: (at: String, file: RecordFile) -> Boolean): List<Boolean> {
        val landed = mutableListOf<Boolean>()
        do {
            place.reset()
            assertEquals(RecordResult.Saved, RecordFile(place.folder).create(StoppedSave.record("old", large = false)))
            if (work == StoppedSave.DISCONNECT) place.seedInbox()
            assertTrue("no death", context.startStopped(landed.size, work, if (drive) 2 else 0).await(30, TimeUnit.SECONDS))
            landed += left("step ${landed.size}", RecordFile(place.folder))
        } while (!place.finished.exists())
        assertEquals("what had landed went back", landed.sorted(), landed)
        assertTrue("$landed", landed.last() && landed.count { !it } > 15)
        return landed
    }

    /** US-83 AC44 */
    @Test fun restartBetweenInboxWrites() = runBlocking<Unit> {
        for (choice in 0..2) {
            var step = 0
            do {
                place.reset()
                val file = RecordFile(place.folder)
                val text = StoreStage.sample
                place.cloud.writeText(text)
                assertEquals(RecordResult.Saved, file.create(text))
                place.readAnswer.writeText(letterRead().inboxAnswer(UploadFiles.Pages(1, false)).toString())
                val box = Dropbox(file, place.remote(), "StoppedSave")
                assertEquals(Kept.YES, box.files.connect("dropbox", "made-up", false) {
                    box.tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
                })
                assertTrue(step < 100)
                assertTrue(context.startStopped(step++, StoppedSave.INBOX, choice).await(60, TimeUnit.SECONDS))
                val owed = file.inbox.owesOff()
                val saved = "## Plan" in (file.read() as RecordResult.Record).text
                withTimeout(30_000) { place.inbox(context, -1) }
                val after = (file.read() as RecordResult.Record).text
                if (owed || choice == 2 && place.finished.exists()) {
                    assertEquals(kotlinx.serialization.json.JsonPrimitive(false),
                        kotlinx.serialization.json.Json.parseToJsonElement(after).jsonObject["profile"]?.jsonObject?.get("inbox"))
                    assertEquals(null, file.inbox.load())
                }
                if (saved || place.finished.exists() && choice == 0) assertTrue("## Plan" in after)
                if (choice != 0) assertFalse("## Plan" in after)
            } while (!place.finished.exists())
            assertTrue(step > 3)
        }
    }

    /** US-83 AC40 */
    @Test fun launchKeepsTheListAndWithdrawalButNoPartialOrCachedFile() = runBlocking {
        place.reset()
        val file = RecordFile(place.folder)
        assertEquals(RecordResult.Saved, file.create(StoreStage.sample))
        place.seedInbox()
        RecordStore(file) { StoreStage.engine }.opened()
        assertEquals("[]", file.inbox.load())
        assertTrue(file.inbox.owesOff())
        assertFalse(File(place.folder, ".inbox.json.tmp").exists())
        assertFalse(file.inbox.cache.exists())
    }

    @Test
    fun aStoppedDisconnectKeepsTheLinkOrTheCheckedCopy() {
        for (drive in listOf(false, true)) stopAtEveryStep(StoppedSave.DISCONNECT, drive) { at, file ->
            val port = CloudFiles(file)
            file.cleanUp()
            port.clearLeftovers()
            if (port.link() == Link.None) {
                place.assertInboxGone()
                assertEquals(at, RecordResult.Absent, file.read(SyncFile.DRIVE_HINT))
                assertEquals(at, StoppedSave.record("new", large = false), port.read())
                assertEquals(at, Kept.YES, port.connect("dropbox", "another", true) { true })
                true
            } else {
                assertEquals(at, "made-up", (port.link() as Link.Connected).account)
                assertTrue(at, file.read(if (drive) SyncFile.DRIVE_HINT else SyncFile.TOKENS) is RecordResult.Record)
                false
            }
        }
    }

    @Test
    fun aStoppedConnectIsNoneOrAWholeFirstConnect() {
        for (drive in listOf(false, true)) stopAtEveryStep(StoppedSave.CONNECT, drive) { at, file ->
            val port = CloudFiles(file)
            val link = port.link()
            file.cleanUp()
            port.clearLeftovers()
            if (link is Link.Connected) {
                if (drive) assertTrue(at, file.read(SyncFile.DRIVE_HINT) is RecordResult.Record)
                assertEquals(at, listOf(if (drive) "google-drive" else "dropbox", if (drive) "first" else "dbid:made-up", true), listOf(link.provider, link.account, link.firstConnect))
            } else {
                assertEquals(at, Link.None, link)
                assertEquals(at, emptyList<String>(), place.folder.list().orEmpty().filter { "sync" in it })
            }
            link is Link.Connected
        }
    }

    @Test
    fun aStoppedSignInIsNoneOrOneWithTokensThatOpen() {
        stopAtEveryStep(StoppedSave.SIGN_IN) { at, file ->
            val port = CloudFiles(file)
            val connected = port.link() is Link.Connected
            val tokens = DropboxTokens(SealedFiles(file, "StoppedSave"), { throw AssertionError("a request was sent") })
            if (connected) assertEquals(at, "test-token-good", (runBlocking { tokens.accessToken(force = false) } as TokenAnswer.Token).value)
            assertFalse("$at: the code could be used again", place.usedTwice.exists())
            file.cleanUp()
            port.clearLeftovers()
            if (!connected) assertEquals(at, emptyList<String>(), place.folder.list().orEmpty().filter { "sync" in it } - "sync-attempt")
            connected
        }
    }

    @Test
    fun aStopAtEachWriteAndRequestNeverReopensAnErasedCopy() = runBlocking {
        for (drive in listOf(false, true)) for (offline in 0..1) stopErase(offline, drive)
    }

    @Test fun stopThroughoutRecoveryDisconnectUS83AC55() = runBlocking<Unit> {
        var step = 0
        do {
            place.reset()
            val file = RecordFile(place.folder)
            val port = CloudFiles(file)
            assertEquals(Kept.YES, port.connect("google-drive", "first", true) { file.keep(SyncFile.DRIVE_HINT, "hint") })
            assertTrue(file.beginFirstRun())
            place.cloud.writeText(StoreStage.sample)
            assertTrue(step < 300)
            assertTrue(context.startStopped(step++, StoppedSave.RECOVERY).await(60, TimeUnit.SECONDS))
            file.cleanUp()
            port.clearLeftovers()
            assertEquals(RecordResult.Absent, file.read())
            assertTrue(place.cloud.readText() == StoreStage.sample)
            if (port.link() == Link.None) {
                assertEquals(RecordResult.Absent, file.read(SyncFile.DRIVE_HINT))
            } else {
                assertTrue((port.link() as Link.Connected).firstConnect)
                assertTrue(file.read(SyncFile.DRIVE_HINT) is RecordResult.Record)
            }
        } while (!place.finished.exists())
        assertEquals(Link.None, CloudFiles(RecordFile(place.folder)).link())
        assertTrue(step > 10)
    }

    /** US-83 AC21 */
    @Test fun driveRestartsThroughTransferUploadAndCopyDown() = runBlocking<Unit> {
        for (work in listOf(StoppedSave.LIFT, StoppedSave.UPLOAD, StoppedSave.LEAVE)) {
            var step = 0
            do {
                place.reset()
                val file = RecordFile(place.folder)
                val old = StoreStage.sample
                assertEquals(RecordResult.Saved, file.create(old))
                place.cloud.writeText(if (work == StoppedSave.LIFT) "" else old)
                if (work != StoppedSave.LIFT) linkDrive(file)
                assertTrue(step < 600)
                assertTrue(context.startStopped(step++, work).await(60, TimeUnit.SECONDS))
                val remote = place.drive()
                val box = Dropbox(file, remote, "StoppedSave", remote)
                val link = box.files.link()
                val linked = link is Link.Connected
                if (work == StoppedSave.LIFT && link is Link.Connected && !link.firstConnect) {
                    // US-83 AC56, before restart can repair the order.
                    assertEquals("google-drive", (file.read(SyncFile.HISTORY) as RecordResult.Record).text)
                }
                val phone = (file.read() as RecordResult.Record).text
                val changed = units(phone) != units(old)
                if (work == StoppedSave.UPLOAD && changed && units(remote.record) == units(old)) {
                    assertTrue(box.files.pending("get") > 0)
                }
                lateinit var host: EngineHost
                try {
                    val store = RecordStore(box.providers) { ports -> EngineHost.open(context.assets, ports).also { host = it } }
                    val expected = if (linked) "synced" else "onPhone"
                    withTimeout(30_000) { store.syncStatus.first { it.status == expected } }
                    assertTrue(OnFile(store.opened().text).ids.containsAll(OnFile(old).ids))
                    if (linked) {
                        assertTrue(file.read(SyncFile.DRIVE_HINT) is RecordResult.Record)
                        host.call(EngineDoor.CLOUD_FLUSH, emptyList())
                        assertTrue(OnFile(remote.record).ids.containsAll(OnFile(old).ids))
                        if (changed) assertEquals(units(phone), units(remote.record))
                    } else {
                        assertTrue(work != StoppedSave.UPLOAD)
                        assertEquals(RecordResult.Absent, file.read(SyncFile.DRIVE_HINT))
                    }
                    if (place.finished.exists()) {
                        assertEquals(work != StoppedSave.LEAVE, linked)
                        if (work == StoppedSave.UPLOAD) assertTrue(changed)
                    }
                } finally {
                    host.close()
                }
            } while (!place.finished.exists())
        }
    }

    private suspend fun stopErase(offline: Int, drive: Boolean) {
        val old = StoreStage.sample
        var step = 0
        do {
            place.reset()
            place.cloud.writeText(old)
            val file = RecordFile(place.folder)
            assertEquals(RecordResult.Saved, file.create(old))
            val box = Dropbox(file, place.remote(), "StoppedSave")
            if (drive) linkDrive(file) else assertEquals(Kept.YES, box.files.connect("dropbox", "made-up", false) {
                box.tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
            })
            place.seedInbox()
            assertTrue(step < 400)
            assertTrue(context.startStopped(step++, StoppedSave.CLOUD_ERASE, offline + if (drive) 2 else 0).await(60, TimeUnit.SECONDS))
            val remote = place.remote()
            val phone = (file.read() as? RecordResult.Record)?.let { OnFile(it.text).epoch } ?: 0L
            val epoch = maxOf(phone, OnFile(remote.record!!).epoch)
            if (offline == 1 && phone > 0) assertTrue(CloudFiles(file).pending("get") > 0)
            val interrupted = file.checking()
            val google = if (drive) place.drive() else null
            if (drive) assertTrue(file.read(SyncFile.DRIVE_HINT) is RecordResult.Record)
            val restart = Dropbox(file, google ?: remote, "StoppedSave", google)
            lateinit var host: EngineHost
            try {
                val store = RecordStore(restart.providers) { ports -> EngineHost.open(context.assets, ports).also { host = it } }
                withTimeout(30_000) { store.syncStatus.first { it.status == "synced" } }
                if (interrupted) assertEquals(Erase.Finished(CloudErase.Unknown), store.eraser.state.value)
                host.call(EngineDoor.CLOUD_FLUSH, emptyList())
                assertEquals(epoch, store.opened().seen.epoch)
                val saved = OnFile(google?.record ?: remote.record!!)
                assertEquals(epoch, saved.epoch)
                if (epoch > 0) {
                    place.assertInboxGone()
                    assertTrue(file.firstRunUnderWay())
                    assertTrue(saved.isEmpty)
                }
                if (place.finished.exists()) assertEquals(1L, epoch)
            } finally {
                host.close()
            }
        } while (!place.finished.exists())
    }

    @Test
    fun aStoppedStoreEditWhileClosedNeverLosesItsMark() {
        for (drive in listOf(false, true)) stopEdit(drive)
    }

    private fun linkDrive(file: RecordFile) {
        assertEquals(Kept.YES, CloudFiles(file).connect("google-drive", "first", false) { file.keep(SyncFile.DRIVE_HINT, "hint") })
    }

    private fun stopEdit(drive: Boolean) {
        val old = StoreStage.sample
        val landed = mutableListOf<Boolean>()
        do {
            place.reset()
            val file = RecordFile(place.folder)
            assertEquals(RecordResult.Saved, file.create(old))
            val port = CloudFiles(file)
            val tokens = DropboxTokens(SealedFiles(file, "StoppedSave"), { HttpReply.Unreached(-1009) })
            if (drive) linkDrive(file) else assertEquals(Kept.YES, port.connect("dropbox", "made-up", firstConnect = false) {
                tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
            })
            assertTrue(context.startStopped(landed.size, StoppedSave.OFFLINE, if (drive) 2 else 0).await(60, TimeUnit.SECONDS))
            val text = (file.read() as RecordResult.Record).text
            landed += units(text) != units(old)
            if (landed.last()) assertTrue(port.pending("get") > 0)
        } while (!place.finished.exists())
        assertEquals(landed.sorted(), landed)
        assertTrue(landed.last() && landed.count { !it } > 15)
    }

    @Test
    fun aStoppedEditIsNeverOnThePhoneUnmarked() {
        stopAtEveryStep(StoppedSave.PORT) { at, file ->
            val new = (file.read() as RecordResult.Record).text == StoppedSave.record("new", large = false)
            if (new) assertTrue(at, CloudFiles(file).pending("get") > 0)
            new
        }
    }
}

internal fun StoppedSave.seedInbox() {
    val inbox = RecordFile(folder).inbox
    inbox.save("[]")
    inbox.oweOff()
    File(folder, ".inbox.json.tmp").writeText("part")
    File(inbox.cache.apply { mkdirs() }, "page").writeText("part")
}

internal fun StoppedSave.assertInboxGone() {
    val inbox = RecordFile(folder).inbox
    assertEquals(null, inbox.load())
    assertFalse(inbox.owesOff())
    assertFalse(File(folder, ".inbox.json.tmp").exists())
    assertFalse(File(folder, "inbox-unlinked").exists())
    assertFalse(inbox.cache.exists())
}
