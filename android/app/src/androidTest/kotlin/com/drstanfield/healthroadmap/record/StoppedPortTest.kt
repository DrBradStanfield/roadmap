package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.cloud.ACCOUNT
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.DropboxTokens
import com.drstanfield.healthroadmap.cloud.GRANT
import com.drstanfield.healthroadmap.cloud.SavedTokens
import com.drstanfield.healthroadmap.cloud.SealedFiles
import com.drstanfield.healthroadmap.cloud.back
import com.drstanfield.healthroadmap.cloud.said
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.instrumentation
import java.util.concurrent.TimeUnit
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
    private fun stopAtEveryStep(work: Int, left: (at: String, file: RecordFile) -> Boolean): List<Boolean> {
        val landed = mutableListOf<Boolean>()
        do {
            place.reset()
            assertEquals(RecordResult.Saved, RecordFile(place.folder).create(StoppedSave.record("old", large = false)))
            assertTrue("no death", context.startStopped(landed.size, work).await(30, TimeUnit.SECONDS))
            landed += left("step ${landed.size}", RecordFile(place.folder))
        } while (!place.finished.exists())
        assertEquals("what had landed went back", landed.sorted(), landed)
        assertTrue("$landed", landed.last() && landed.count { !it } > 15)
        return landed
    }

    @Test
    fun aStoppedDisconnectKeepsTheLinkOrTheCheckedCopy() {
        stopAtEveryStep(StoppedSave.DISCONNECT) { at, file ->
            val port = CloudFiles(file)
            file.cleanUp()
            port.clearLeftovers()
            if (port.link() == Link.None) {
                assertEquals(at, StoppedSave.record("new", large = false), port.read())
                assertEquals(at, Kept.YES, port.connect("dropbox", "another", true) { true })
                true
            } else {
                assertEquals(at, "made-up", (port.link() as Link.Connected).account)
                assertTrue(at, file.read(SyncFile.TOKENS) is RecordResult.Record)
                false
            }
        }
    }

    @Test
    fun aStoppedConnectIsNoneOrAWholeFirstConnect() {
        stopAtEveryStep(StoppedSave.CONNECT) { at, file ->
            val port = CloudFiles(file)
            val link = port.link()
            file.cleanUp()
            port.clearLeftovers()
            if (link is Link.Connected) {
                assertEquals(at, listOf("dropbox", "dbid:made-up", true), listOf(link.provider, link.account, link.firstConnect))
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
        for (offline in 0..1) stopErase(offline)
    }

    private suspend fun stopErase(offline: Int) {
        val old = StoreStage.sample
        var step = 0
        do {
            place.reset()
            place.cloud.writeText(old)
            val file = RecordFile(place.folder)
            assertEquals(RecordResult.Saved, file.create(old))
            val box = Dropbox(file, place.remote(), "StoppedSave")
            assertEquals(Kept.YES, box.files.connect("dropbox", "made-up", false) {
                box.tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
            })
            assertTrue(step < 400)
            assertTrue(context.startStopped(step++, StoppedSave.CLOUD_ERASE, offline).await(60, TimeUnit.SECONDS))
            val remote = place.remote()
            val phone = (file.read() as? RecordResult.Record)?.let { OnFile(it.text).epoch } ?: 0L
            val epoch = maxOf(phone, OnFile(remote.record!!).epoch)
            if (offline == 1 && phone > 0) assertTrue(CloudFiles(file).pending("get") > 0)
            val interrupted = file.checking()
            val restart = Dropbox(file, HttpSender {
                if (it.url.endsWith("/oauth2/token")) said(200, GRANT.replace(ACCOUNT, "made-up")) else remote.send(it)
            }, "StoppedSave")
            lateinit var host: EngineHost
            try {
                val store = RecordStore(restart.providers) { ports -> EngineHost.open(context.assets, ports).also { host = it } }
                if (file.read(SyncFile.TOKENS) == RecordResult.Absent) {
                    assertTrue(epoch > 0)
                    withTimeout(30_000) { store.syncStatus.first { it.status == "problem" } }
                    val address = checkNotNull(store.beginSignIn("dropbox"))
                    assertTrue(restart.signIn.returned(back(address, "code=made-up")))
                }
                withTimeout(30_000) { store.syncStatus.first { it.status == "synced" } }
                if (interrupted) assertEquals(Erase.Finished(CloudErase.Unknown), store.eraser.state.value)
                host.call(EngineDoor.CLOUD_FLUSH, emptyList())
                assertEquals(epoch, store.opened().seen.epoch)
                assertEquals(epoch, OnFile(remote.record!!).epoch)
                if (epoch > 0) {
                    assertTrue(file.firstRunUnderWay())
                    assertTrue(OnFile(remote.record!!).isEmpty)
                }
                if (place.finished.exists()) assertEquals(1L, epoch)
            } finally {
                host.close()
            }
        } while (!place.finished.exists())
    }

    @Test
    fun aStoppedStoreEditWhileClosedNeverLosesItsMark() {
        val old = StoreStage.sample
        val landed = mutableListOf<Boolean>()
        do {
            place.reset()
            val file = RecordFile(place.folder)
            assertEquals(RecordResult.Saved, file.create(old))
            val port = CloudFiles(file)
            val tokens = DropboxTokens(SealedFiles(file, "StoppedSave"), { HttpReply.Unreached(-1009) })
            assertEquals(Kept.YES, port.connect("dropbox", "made-up", firstConnect = false) {
                tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
            })
            assertTrue(context.startStopped(landed.size, StoppedSave.OFFLINE).await(60, TimeUnit.SECONDS))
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
