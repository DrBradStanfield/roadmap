package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.BuildConfig
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC40 */
class InboxFenceTest {
    private val first = InboxScope(1, "first", 0, "before")
    private var current: InboxScope? = first
    private val fence = InboxFence { current }.apply { send(InboxEvent.View(first, null)) }
    private val api = "https://api.dropboxapi.com/2/files/"
    private val download = "https://content.dropboxapi.com/2/files/download"
    private val headers = mapOf("Authorization" to "Bearer native-token:dropbox")
    private val list = """{"path":"/Inbox","recursive":true}"""
    private val next = """{"cursor":"page-2"}"""

    private fun post(route: String, body: String?) =
        EngineHttp.check("POST", api + route, headers, body?.encodeToByteArray(), fence)

    /** US-83 AC42 */
    @Test fun enginePublishesViewsAcrossThreads() {
        assertTrue(java.lang.reflect.Modifier.isVolatile(InboxPort::class.java.getDeclaredField("view").modifiers))
    }

    @Test fun aCurrentRecordSetsPermissionFromEveryState() {
        val next = first.copy(generation = 1, erase = "after")
        for (state in listOf(InboxPermit.Closed, InboxPermit.Off(first), InboxPermit.Listing(first), InboxPermit.Reading(first))) {
            assertSame(InboxPermit.Closed, transition(state, InboxEvent.End))
            for (absent in listOf(null, JsonNull)) {
                assertEquals(next, (transition(state, InboxEvent.View(next, absent)) as InboxPermit.Listing).scope)
            }
            for (off in listOf(JsonPrimitive(false), JsonPrimitive("true"))) {
                assertEquals(next, (transition(state, InboxEvent.View(next, off)) as InboxPermit.Off).scope)
            }
            val agreed = InboxEvent.View(next, JsonPrimitive(true))
            val reading = transition(state, agreed) as InboxPermit.Reading
            assertEquals(next, reading.scope)
            assertSame(reading, transition(reading, agreed))
        }
    }

    @Test fun aStaleYesCannotAuthorizeALaterScope() {
        for (other in listOf(first.copy(account = "other"), first.copy(session = 2),
            first.copy(generation = 1), first.copy(erase = "after"))) {
            current = first
            fence.send(InboxEvent.View(first, JsonPrimitive(false)))
            fence.send(InboxEvent.View(other, JsonPrimitive(true)))
            current = other
            assertNull(fence.ticket(true))
        }
    }

    @Test fun onlyTheExactFolderAndArgumentsPass() {
        val refused = mapOf(
            "list_folder" to listOf(null, "", "[]", "{}", """{"path":"/Inbox"}""",
                """{"path":["/Inbox"],"recursive":true}""", """{"path":"/Inbox","recursive":1}""",
                """{"path":"/Inbox","recursive":"true"}""", """{"path":"/Inbox","recursive":true,"include_deleted":true}""") +
                listOf("", "/Inbox/..", "/inbox", "/Inbox/nested", "/Other").map { list.replace("/Inbox", it) },
            "create_folder_v2" to listOf("""{"path":"/Other"}""", """{"path":"/Inbox","autorename":true}"""),
            "list_folder/continue" to listOf(next, """{"cursor":1}""", "{}"),
            "get_metadata" to listOf(list),
        )
        for ((path, bodies) in refused) for (body in bodies) assertNull(path, post(path, body))
        for (path in listOf("list_folder/", "list_folder?arg=x", "list_folder#x", "list_folder/..", "list%5ffolder")) {
            assertNull(path, post(path, list))
        }
        val url = api + "list_folder"
        for (bad in listOf(url.replace("https", "http"), url.replace("api.", "user@api."),
            url.replace(".com", ".com:8080"), url.replace(".com", ".com.invalid"))) {
            assertNull(EngineHttp.check("POST", bad, headers, list.encodeToByteArray(), fence))
        }
        assertNull(EngineHttp.check("GET", url, headers, list.encodeToByteArray(), fence))
        for (bad in listOf(headers + ("Cookie" to "x"), mapOf("Authorization" to "Bearer native-token:google-drive"))) {
            assertNull(EngineHttp.check("POST", url, bad, list.encodeToByteArray(), fence))
        }
        val extra = headers + mapOf("Content-Length" to "1", "Dropbox-API-Arg" to "{}")
        val sent = EngineHttp.check("POST", url, extra, """{ "recursive":true,"path":"/Inbox"}""".encodeToByteArray(), fence)
        assertEquals(mapOf("content-type" to "application/json"), sent?.headers)
        assertEquals(list, sent?.body?.decodeToString())
        assertNotNull(post("list_folder", list.replace("true", "false")))
        assertNotNull(post("create_folder_v2", """{"path":"/Inbox"}"""))
        current = null
        assertNull(post("list_folder", list))
    }

    @Test fun aLateReplyCannotGiveAnotherSessionACursor() {
        val ticket = checkNotNull(post("list_folder", list)?.ticket)
        ticket.keep(next.encodeToByteArray())
        assertEquals(next, post("list_folder/continue", next)?.body?.decodeToString())
        assertNull(post("list_folder/continue", """{"cursor":"page-2","path":""}"""))
        val second = first.copy(session = 2)
        current = second
        fence.send(InboxEvent.View(second, null))
        ticket.keep(next.encodeToByteArray())
        assertNull(post("list_folder/continue", next))
    }

    private fun args(path: String) = headers + ("Dropbox-API-Arg" to """{"path":"$path"}""")

    @Test fun theSenderKeepsOrdinaryPathsSeparate() {
        fence.send(InboxEvent.View(first, JsonPrimitive(true)))
        for (path in listOf("/record", "/other", "/Inbox/file", "id:", "rev:../file", "id:abc", "rev:123")) {
            val raw = HttpRequest("POST", download, args(path).mapKeys { it.key.lowercase() }, null)
            assertEquals(path, path == "/record", raw.allowedDownload { it == "/record" })
            val allowed = checkNotNull(EngineHttp.check("POST", download, args(path), null, fence))
            val sent = HttpRequest("POST", download, allowed.headers, allowed.body, allowed.ticket)
            assertEquals(path, path in setOf("/record", "id:abc", "rev:123"), sent.allowedDownload { it == "/record" })
        }
    }

    @Test fun bothDownloadFormsNeedTheSameLivePermission() {
        assertFalse(BuildConfig.INBOX_ENABLED)
        for (ref in listOf("id:abc", "rev:123")) {
            assertNull(EngineHttp.check("POST", download, args(ref), null))
            fence.send(InboxEvent.View(first, null))
            assertNull(EngineHttp.check("POST", download, args(ref), null, fence))
            fence.send(InboxEvent.View(first, JsonPrimitive(true)))
            val ticket = checkNotNull(EngineHttp.check("POST", download, args(ref), null, fence)?.ticket)
            assertTrue(ticket.live())
            for (other in listOf(null, first.copy(account = "other"), first.copy(session = 2),
                first.copy(generation = 1), first.copy(erase = "after"))) {
                current = other
                assertFalse(ticket.live())
            }
            current = first
            fence.send(InboxEvent.View(first, JsonPrimitive(false)))
            assertFalse(ticket.live())
            assertNull(post("list_folder", list))
            fence.send(InboxEvent.View(first, JsonPrimitive(true)))
            assertFalse(ticket.live())
            assertNotNull(fence.ticket(download = true))
            fence.send(InboxEvent.End)
            assertNull(fence.ticket(download = true))
        }
    }

    @Test fun aDifferentAccountAfterTheTokenStopsDispatch() = runBlocking {
        for (url in listOf(api + "list_folder", download)) for (change in listOf(false, true)) {
            current = first
            fence.send(InboxEvent.View(first, JsonPrimitive(true)))
            val cloud = object : CloudPort, InboxCloud {
                override val inbox = fence
                override fun notify(event: String, payload: String, session: Int) = Unit
                override suspend fun accessToken(provider: String, force: Boolean): TokenAnswer {
                    if (change) current = first.copy(account = "other")
                    return TokenAnswer.Token("token")
                }
            }
            var sent = 0
            val sender = HttpSender {
                sent++
                HttpReply.Answered(200, "", emptyMap(), next.encodeToByteArray())
            }
            val answer = CompletableDeferred<List<Any?>>()
            val natives = EngineNatives(EnginePorts(sender, cloud), this) { _, values -> answer.complete(values) }
            val fields = if (url == download) args("rev:123") else headers
            natives.call("http", listOf("POST", url, Json.encodeToString(fields), list.encodeToByteArray(), 1L))
            assertEquals(if (change) 0 else 200, withTimeout(2000) { answer.await() }.first())
            assertEquals(if (change) 0 else 1, sent)
        }
    }
}
