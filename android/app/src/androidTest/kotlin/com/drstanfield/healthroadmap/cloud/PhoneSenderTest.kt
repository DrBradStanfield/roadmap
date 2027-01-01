package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpReply.Answered
import com.drstanfield.healthroadmap.engine.HttpReply.Unreached
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.InboxEvent
import com.drstanfield.healthroadmap.engine.InboxFence
import com.drstanfield.healthroadmap.engine.InboxScope
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import kotlin.concurrent.thread
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC2 and AC21. The app's one sender, over a server on this phone. */
class PhoneSenderTest {
    private val upload = "https://content.dropboxapi.com/2/files/upload"
    private val bytes = ByteArray(256) { it.toByte() }

    private fun post(body: ByteArray? = bytes, headers: Map<String, String> = emptyMap()) = HttpRequest("POST", upload, headers, body)

    private fun ask(request: HttpRequest = post(), readMillis: Int = 10_000, times: Int = 1, then: (HttpRequest) -> Then): Pair<List<HttpReply>, List<HttpRequest>> =
        FakeWeb(then).use { web ->
            val sender = web.sender(readMillis)
            runBlocking { List(times) { sender.send(request) } } to web.asked.toList()
        }

    @Test
    fun aRequestAndItsAnswerCrossWhole() {
        val (replies, asked) = ask(post(headers = mapOf("dropbox-api-arg" to """{"path":"/a"}""", "content-length" to "9"))) {
            Then.Answer(Answered(200, "Fine", mapOf("Dropbox-API-Result" to """{"rev":"1"}""", "set-cookie" to "a=b"), bytes))
        }
        val reply = replies.single() as Answered
        assertEquals(listOf(200, "Fine", """{"rev":"1"}"""), listOf(reply.status, reply.statusText, reply.headers["dropbox-api-result"]))
        assertArrayEquals(bytes, reply.body)
        val sent = asked.single()
        assertEquals(listOf("POST", upload, """{"path":"/a"}""", "HealthRoadmap", "256"), listOf(sent.method, sent.url) + listOf("dropbox-api-arg", "user-agent", "content-length").map(sent.headers::get))
        assertArrayEquals(bytes, sent.body)
    }

    @Test
    fun patchReturnsTheAnswer() {
        val request = HttpRequest("PATCH", "https://www.googleapis.com/upload/drive/v3/files/test", mapOf("content-type" to "application/json"), bytes)
        val (replies, asked) = ask(request) { answer(200, "saved") }
        assertEquals("saved", (replies.single() as Answered).body.decodeToString())
        assertEquals("application/json", asked.single().headers["content-type"])
        assertEquals(request.url, asked.single().url)
    }

    @Test
    fun patchSendsTheBodyOnceEvenWhenTheAnswerIsLost() {
        val request = HttpRequest("PATCH", "https://www.googleapis.com/upload/drive/v3/files/test", emptyMap(), bytes)
        val (replies, asked) = ask(request) { Then.HangUp }
        assertTrue(replies.single() is Unreached)
        assertEquals("PATCH", asked.single().method)
        assertArrayEquals(bytes, asked.single().body)
    }

    @Test
    fun nothingIsKeptFromOneRequestToTheNext() {
        val get = HttpRequest("GET", "https://www.googleapis.com/drive/v3/files", emptyMap(), null)
        val (_, asked) = ask(get, times = 2) { answer(200, "x", mapOf("set-cookie" to "a=b", "cache-control" to "max-age=600", "etag" to "e")) }
        assertEquals(2, asked.size)
        for (name in listOf("cookie", "if-none-match")) assertNull(name, asked.last().headers[name])
    }

    @Test
    fun anEmptyPostSaysItIsEmpty() {
        val (_, asked) = ask(post(body = null)) { answer(200) }
        assertEquals("0", asked.single().headers["content-length"])
    }

    @Test
    fun aRedirectIsHandedBackAndNeverFollowed() {
        for (status in listOf(301, 302, 303, 307, 308)) for (method in listOf("POST", "GET", "PATCH")) {
            val (replies, asked) = ask(HttpRequest(method, upload, mapOf("authorization" to "Bearer test-token-good"), null)) { answer(status, headers = mapOf("location" to "/elsewhere")) }
            assertEquals("$method $status", status, (replies.single() as Answered).status)
            assertEquals("$method $status", 1, asked.size)
        }
    }

    @Test
    fun aRefusalKeepsItsBodyAndHeaders() {
        for (status in listOf(400, 401, 403, 408, 409, 429, 500, 503)) {
            val (replies, asked) = ask { answer(status, "why", mapOf("retry-after" to "7")) }
            val reply = replies.single() as Answered
            assertEquals("$status", listOf(status, "why", "7"), listOf(reply.status, reply.body.decodeToString(), reply.headers["retry-after"]))
            assertEquals("$status", 1, asked.size)
        }
    }

    @Test
    fun anotherAddressCanBeTriedBeforeSending() {
        assertTrue(PhoneSender().client.retryOnConnectionFailure)
    }

    @Test
    fun aLostAnswerOnAReusedConnectionNeverRepeatsTheRequest() {
        val get = HttpRequest("GET", upload, emptyMap(), null)
        val patch = HttpRequest("PATCH", upload, emptyMap(), bytes)
        for (request in listOf(get, patch, post(), post(ByteArray(0)), post(null))) {
            var requests = 0
            val (replies, asked) = ask(request, times = 2) {
                if (++requests == 1) answer(200) else Then.HangUp
            }
            assertEquals(200, (replies.first() as Answered).status)
            assertEquals(request.method, Unreached(-1005), replies.last())
            assertEquals(request.method, 2, asked.size)
        }
    }

    @Test
    fun aSilentServerATurnedAwayConnectionAndABadHandshakeEachHaveTheirCode() = runBlocking {
        assertEquals(Unreached(-1001), ask(readMillis = 300) { Then.Hold }.first.single())
        val shut = FakeWeb { answer(200) }.apply { close() }
        assertEquals(Unreached(-1004), shut.sender().send(post()))
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
            thread(isDaemon = true) { server.accept().use { it.getOutputStream().write("not a handshake".encodeToByteArray()); it.getInputStream().readBytes() } }
            val sender = PhoneSender { URL("https://127.0.0.1:${server.localPort}/") }
            assertEquals(Unreached(-1200), sender.send(post()))
        }
    }

    @Test
    fun aCancelledRequestIsCutOffAtOnce() = runBlocking {
        FakeWeb { Then.Hold }.use { web ->
            val asking = launch(Dispatchers.Default) { web.sender(readMillis = 60_000).send(post()) }
            withTimeout(10_000) {
                while (web.asked.isEmpty()) delay(10)
                asking.cancelAndJoin()
                while (web.hungUpOn == 0) delay(10)
            }
            assertEquals(1, web.asked.size)
        }
    }

    @Test
    fun aCallerOnTheMainThreadNeverWaitsOnIt() = runBlocking {
        FakeWeb { answer(200) }.use { web ->
            val reply = withContext(Dispatchers.Main) { web.sender().send(post()) }
            assertTrue("$reply", reply is Answered)
        }
    }

    @Test fun withdrawnInboxTicketStopsBeforeSendingUS83AC40() {
        val scope = InboxScope(1, "account", 0, "before")
        val fence = InboxFence { scope }
        fence.send(InboxEvent.View(scope, null))
        val ticket = checkNotNull(fence.ticket(false))
        val request = HttpRequest("POST", upload, emptyMap(), bytes, ticket)
        fence.send(InboxEvent.End)
        val (replies, sent) = ask(request) { answer(200, "unexpected") }
        assertTrue(replies.single() is Unreached)
        assertTrue(sent.isEmpty())
    }
}
