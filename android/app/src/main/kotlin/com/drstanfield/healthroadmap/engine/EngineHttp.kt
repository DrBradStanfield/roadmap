package com.drstanfield.healthroadmap.engine

import java.net.URI
import java.net.URLDecoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** The requests the engine may ask for, the same list as the iPhone's EngineHTTP.swift. Never follow a redirect. */
internal object EngineHttp {
    const val SENTINEL = "native-token:"

    data class Route(val provider: String, val method: String, val host: String, val path: List<String>, val query: Set<String> = emptySet())

    class Allowed(val provider: String, val headers: Map<String, String>, val body: ByteArray?)

    private const val DROPBOX = "dropbox"
    private const val DRIVE = "google-drive"
    private const val DROPBOX_API = "api.dropboxapi.com"
    private const val DROPBOX_CONTENT = "content.dropboxapi.com"
    private const val GOOGLE = "www.googleapis.com"

    /** "*" is one Drive file id. */
    val routes = listOf(
        Route(DROPBOX, "POST", DROPBOX_CONTENT, listOf("2", "files", "download")),
        Route(DROPBOX, "POST", DROPBOX_CONTENT, listOf("2", "files", "upload")),
        Route(DROPBOX, "POST", DROPBOX_API, listOf("2", "files", "create_folder_v2")),
        Route(DROPBOX, "POST", DROPBOX_API, listOf("2", "files", "list_folder")),
        Route(DROPBOX, "POST", DROPBOX_API, listOf("2", "files", "list_folder", "continue")),
        Route(DRIVE, "GET", GOOGLE, listOf("drive", "v3", "files"), setOf("q", "spaces", "fields", "pageSize", "pageToken")),
        Route(DRIVE, "POST", GOOGLE, listOf("drive", "v3", "files"), setOf("fields")),
        Route(DRIVE, "GET", GOOGLE, listOf("drive", "v3", "files", "*"), setOf("fields", "alt")),
        Route(DRIVE, "POST", GOOGLE, listOf("upload", "drive", "v3", "files"), setOf("uploadType", "fields")),
        Route(DRIVE, "PATCH", GOOGLE, listOf("upload", "drive", "v3", "files", "*"), setOf("uploadType", "fields")),
    )

    private val passedHeaders = setOf("content-type", "dropbox-api-arg", "accept", "content-length")
    private val fileId = Regex("[A-Za-z0-9_-]+")

    /** Null refuses the request. `cursors`: the pages an allowed Inbox listing handed out. */
    fun check(method: String, url: String, headers: Map<String, String>, body: ByteArray?, cursors: Set<String> = emptySet()): Allowed? {
        val route = routeOf(method, url) ?: return null
        val sent = headers.mapKeys { (name, _) -> name.lowercase() }
        if (sent["authorization"] != "Bearer $SENTINEL${route.provider}") return null
        val passed = sent - "authorization"
        if (passed.size != headers.size - 1 || !passedHeaders.containsAll(passed.keys)) return null
        if (route.host != DROPBOX_API) return Allowed(route.provider, passed, body)
        val rebuilt = inboxBody(route.path.last(), body, cursors) ?: return null
        return Allowed(route.provider, mapOf("content-type" to "application/json"), rebuilt.encodeToByteArray())
    }

    private fun routeOf(method: String, url: String): Route? {
        val address = runCatching { URI(url) }.getOrNull() ?: return null
        if (address.scheme != "https" || address.rawUserInfo != null || address.rawFragment != null) return null
        if (address.port != -1 && address.port != 443) return null
        val segments = address.rawPath.split("/").drop(1)
        val route = routes.firstOrNull {
            it.method == method.uppercase() && it.host == address.host?.lowercase() && matches(it.path, segments)
        } ?: return null
        val names = address.rawQuery?.split("&").orEmpty().map { URLDecoder.decode(it.substringBefore("="), "UTF-8") }
        return route.takeIf { it.query.containsAll(names) }
    }

    private fun matches(pattern: List<String>, segments: List<String>): Boolean =
        pattern.size == segments.size && pattern.zip(segments).all { (want, got) -> if (want == "*") fileId.matches(got) else want == got }

    /** Dropbox is held to the Inbox folder by a body built here, never the engine's own. */
    private fun inboxBody(call: String, body: ByteArray?, cursors: Set<String>): String? {
        val asked = runCatching { Json.parseToJsonElement(body?.decodeToString().orEmpty()) }.getOrNull() as? JsonObject ?: return null
        val path = JsonPrimitive("/Inbox")
        return when (call) {
            "create_folder_v2" -> JsonObject(mapOf("path" to path)).takeIf { it == asked }
            "list_folder" -> (asked["recursive"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
                ?.let { JsonObject(mapOf("path" to path, "recursive" to JsonPrimitive(it))) }?.takeIf { it == asked }
            else -> asked.takeIf { (it["cursor"] as? JsonPrimitive)?.isString == true && it.size == 1 && it["cursor"] in cursors.map(::JsonPrimitive) }
        }?.toString()
    }
}
