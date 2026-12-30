package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.EngineBridge
import com.drstanfield.healthroadmap.bridge.EngineDoor
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The host's edges, over a stand-in engine (host-probe.js). */
class EngineHostTest {
    private val sender = HttpSender { error("a refused request was sent") }
    private val host = open(EnginePorts(http = sender))

    private fun open(ports: EnginePorts) = runBlocking { EngineHost.open(appText("engine-host.js"), testText("host-probe.js"), ports) }

    @After
    fun close() = host.close()

    private suspend fun text(door: EngineDoor, vararg args: Any?): String? = host.call(door, args.toList()).text

    private val EngineResult<DoorAnswer>.text: String?
        get() = ((this as? EngineResult.Answer)?.value as? DoorAnswer.Text)?.text

    private val refused = """[0,"This app does not send that request.","{\"kind\":\"refused\"}"]"""

    @Test
    fun textCrossesExactly() = runBlocking {
        for (sent in listOf("", "plain", "é µ ≥ ١٢", "😀 family", "a\u0000b", " ", "x".repeat(3_000_000))) {
            assertTrue(sent.take(20), text(EngineDoor.PLAN_JSON, sent) == sent)
        }
    }

    @Test
    fun bytesCrossExactlyBothWays() = runBlocking {
        assertEquals("[0,1,127,128,255]", text(EngineDoor.DOCUMENT_SAVE, "", "", "", byteArrayOf(0, 1, 127, -128, -1)))
        val answer = (host.call(EngineDoor.DOCUMENT_ORIGINAL, listOf("é😀")) as EngineResult.Answer).value as DoorAnswer.Bytes
        assertArrayEquals("é😀".encodeToByteArray(), answer.bytes)
        assertEquals("3", text(EngineDoor.NUMBER_JSON, "size"))
    }

    @Test
    fun theEngineGetsEveryNativeOfTheBridge() = runBlocking {
        assertEquals("${EngineBridge.NATIVES.sorted().joinToString(",")},36", text(EngineDoor.NUMBER_JSON, "globals"))
    }

    @Test
    fun aCallbackIsAnsweredLaterAndOtherDoorsAnswerMeanwhile() = runBlocking {
        val later = async(start = CoroutineStart.UNDISPATCHED) { text(EngineDoor.CLOUD_FLUSH) }
        assertEquals("now", text(EngineDoor.PLAN_JSON, "now"))
        assertTrue(later.isActive)
        assertEquals("later", withTimeout(5_000) { later.await() })
    }

    @Test
    fun aClearedTimerNeverRuns() = runBlocking {
        assertEquals("cleared", text(EngineDoor.CLOUD_REFRESH))
    }

    @Test
    fun aRequestOutsideTheListIsRefusedAndNeverSent() = runBlocking {
        for (url in listOf("https://example.com/", "http://content.dropboxapi.com/2/files/download", "https://api.dropboxapi.com/2/files/delete_v2")) {
            assertEquals(url, refused, text(EngineDoor.CLOUD_ERASE, url))
        }
    }

    @Test
    fun withNoSenderAnAllowedRequestIsRefusedToo() = runBlocking {
        open(EnginePorts()).use {
            assertEquals(refused, it.call(EngineDoor.CLOUD_ERASE, listOf("https://content.dropboxapi.com/2/files/download")).text)
        }
    }

    @Test
    fun aRunawayDoorBreaksAloneAndTheNextAnswers() = runBlocking {
        for (runaway in listOf("overflow", "fill", "nothing")) {
            val answer = host.call(EngineDoor.NUMBER_JSON, listOf(runaway))
            assertTrue("$runaway: $answer", answer is EngineResult.Broken)
            assertEquals("after $runaway", "fine", text(EngineDoor.PLAN_JSON, "fine"))
        }
    }

    @Test
    fun aDoorTheEngineLacksIsMissing() = runBlocking {
        assertEquals(EngineResult.Missing("inboxStart"), host.call(EngineDoor.INBOX_START, listOf(null)))
    }

    @Test
    fun cancellingACallerLeavesTheEngineUsable() = runBlocking {
        val waiting = launch(start = CoroutineStart.UNDISPATCHED) { host.call(EngineDoor.CLOUD_CLOSE, listOf(false)) }
        waiting.cancelAndJoin()
        assertEquals("still here", text(EngineDoor.PLAN_JSON, "still here"))
    }

    @Test
    fun closingAnswersEveryoneWaitingAndEveryCallAfter() = runBlocking {
        val waiting = async(start = CoroutineStart.UNDISPATCHED) { host.call(EngineDoor.CLOUD_CLOSE, listOf(false)) }
        delay(100)
        host.close()
        val closed = EngineResult.Broken("the engine is closed")
        assertEquals(closed, withTimeout(5_000) { waiting.await() })
        assertEquals(closed, withTimeout(5_000) { host.call(EngineDoor.PLAN_JSON, listOf("late")) })
    }
}
