package com.drstanfield.healthroadmap.engine

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class EngineHttpTest {
    private val json = Json { ignoreUnknownKeys = true }

    private fun check(
        url: String,
        method: String = "POST",
        provider: String = "dropbox",
        body: String? = null,
        cursors: Set<String> = emptySet(),
        headers: Map<String, String> = emptyMap(),
    ) = EngineHttp.check(method, url, mapOf("Authorization" to "Bearer native-token:$provider") + headers, body?.encodeToByteArray(), cursors)

    private fun inbox(call: String, body: String?, cursors: Set<String> = emptySet()): String? =
        check("https://api.dropboxapi.com/2/files/$call", body = body, cursors = cursors)?.body?.decodeToString()

    @Serializable
    private class Table(val routes: List<Row>)

    @Serializable
    private data class Row(val provider: String, val method: String, val host: String, val path: List<String>, val query: Set<String>)

    @Test
    fun theListIsTheSharedRouteTable() {
        val table = checkNotNull(javaClass.classLoader?.getResource("engine-routes-cases.json")).readText()
        val shared = json.decodeFromString<Table>(table).routes
        val ours = EngineHttp.routes.map { Row(it.provider, it.method, it.host, it.path, it.query) }
        assertEquals(shared.size, ours.size)
        assertEquals(shared.toSet(), ours.toSet())
    }

    @Test
    fun anAllowedRequestLosesItsSentinel() {
        val sent = check("https://content.dropboxapi.com/2/files/download", headers = mapOf("Dropbox-API-Arg" to "{}"))
        assertEquals(mapOf("dropbox-api-arg" to "{}"), sent?.headers)
        assertNotNull(check("https://www.googleapis.com/drive/v3/files/a-B_9?alt=media", "GET", "google-drive"))
    }

    @Test
    fun anythingElseIsRefused() {
        val drive = "https://www.googleapis.com/drive/v3/files"
        listOf(
            "http://content.dropboxapi.com/2/files/download",
            "https://content.dropboxapi.com.example.com/2/files/download",
            "https://example.com@content.dropboxapi.com/2/files/download",
            "https://content.dropboxapi.com:8443/2/files/download",
            "https://content.dropboxapi.com/2/files/download/",
            "https://content.dropboxapi.com/2/files/download?access_token=x",
            "https://content.dropboxapi.com/2/files/download#x",
            "https://api.dropboxapi.com/2/files/delete_v2",
            "not a url",
        ).forEach { assertNull(it, check(it)) }
        listOf("$drive/a%2Fb", "$drive/a/permissions", "$drive/..", "$drive?key=x").forEach { assertNull(it, check(it, "GET", "google-drive")) }
        assertNull("delete", check("$drive/a", "DELETE", "google-drive"))
        assertNull("another provider's sentinel", check("https://content.dropboxapi.com/2/files/download", provider = "google-drive"))
        assertNull("a header not listed", check("https://content.dropboxapi.com/2/files/download", headers = mapOf("Cookie" to "x")))
    }

    @Test
    fun dropboxIsHeldToTheInbox() {
        assertEquals("""{"path":"/Inbox"}""", inbox("create_folder_v2", """{ "path" : "/Inbox" }"""))
        assertEquals("""{"path":"/Inbox","recursive":true}""", inbox("list_folder", """{"recursive":true,"path":"\/Inbox"}"""))
        assertEquals("""{"cursor":"page-2"}""", inbox("list_folder/continue", """{ "cursor": "page-2" }""", setOf("page-2")))
        listOf(
            "list_folder" to null, "list_folder" to "", "list_folder" to "[]", "list_folder" to "{}",
            "list_folder" to """{"path":"","recursive":true}""", "list_folder" to """{"path":"/Inbox/..","recursive":true}""",
            "list_folder" to """{"path":"/inbox","recursive":true}""", "list_folder" to """{"path":["/Inbox"],"recursive":true}""",
            "list_folder" to """{"path":"/Inbox","recursive":1}""", "list_folder" to """{"path":"/Inbox"}""",
            "list_folder" to """{"path":"/Inbox","recursive":true,"include_deleted":true}""",
            "create_folder_v2" to """{"path":"/Other"}""", "create_folder_v2" to """{"path":"/Inbox","autorename":true}""",
            "list_folder/continue" to """{"cursor":"made-up"}""", "list_folder/continue" to """{"cursor":1}""", "list_folder/continue" to "{}",
        ).forEach { (call, body) -> assertNull("$call $body", inbox(call, body, setOf("page-2"))) }
    }
}
