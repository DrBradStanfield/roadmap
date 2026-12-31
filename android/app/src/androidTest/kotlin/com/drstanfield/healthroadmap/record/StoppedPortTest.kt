package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.engine.instrumentation
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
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
    fun aStoppedEditIsNeverOnThePhoneUnmarked() {
        stopAtEveryStep(StoppedSave.PORT) { at, file ->
            val new = (file.read() as RecordResult.Record).text == StoppedSave.record("new", large = false)
            if (new) assertTrue(at, CloudFiles(file).pending("get") > 0)
            new
        }
    }
}
