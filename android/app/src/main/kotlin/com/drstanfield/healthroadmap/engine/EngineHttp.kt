package com.drstanfield.healthroadmap.engine

import java.net.URI
import java.net.URLDecoder

internal object EngineHttp {
    const val SENTINEL = "native-token:"

    data class Route(val provider: String, val method: String, val host: String, val path: List<String>, val query: Set<String> = emptySet())

    class Allowed(
        val provider: String, val headers: Map<String, String>, val body: ByteArray?,
        val ticket: InboxFence.Ticket? = null, val call: InboxCall? = null,
    )

    private const val DROPBOX = "dropbox"
    private const val DRIVE = "google-drive"
    private const val DROPBOX_CONTENT = "content.dropboxapi.com"
    private const val GOOGLE = "www.googleapis.com"

    /** "*" is one Drive file id. */
    val routes = listOf(
        Route(DROPBOX, "POST", DROPBOX_CONTENT, listOf("2", "files", "download")),
        Route(DROPBOX, "POST", DROPBOX_CONTENT, listOf("2", "files", "upload")),
        Route(DRIVE, "GET", GOOGLE, listOf("drive", "v3", "files"), setOf("q", "spaces", "fields", "pageSize", "pageToken")),
        Route(DRIVE, "POST", GOOGLE, listOf("drive", "v3", "files"), setOf("fields")),
        Route(DRIVE, "GET", GOOGLE, listOf("drive", "v3", "files", "*"), setOf("fields", "alt")),
        Route(DRIVE, "POST", GOOGLE, listOf("upload", "drive", "v3", "files"), setOf("uploadType", "fields")),
        Route(DRIVE, "PATCH", GOOGLE, listOf("upload", "drive", "v3", "files", "*"), setOf("uploadType", "fields")),
    )

    val inboxRoutes = InboxCall.entries.map { Route(DROPBOX, "POST", "api.dropboxapi.com", it.path) }

    private val passedHeaders = setOf("content-type", "dropbox-api-arg", "accept", "content-length")
    private val fileId = Regex("[A-Za-z0-9_-]+")

    /** Null refuses the request. */
    fun check(method: String, url: String, headers: Map<String, String>, body: ByteArray?, inbox: InboxFence? = null): Allowed? {
        val route = routeOf(method, url, if (inbox == null) routes else routes + inboxRoutes) ?: return null
        val sent = headers.mapKeys { (name, _) -> name.lowercase() }
        if (sent["authorization"] != "Bearer $SENTINEL${route.provider}") return null
        val passed = sent - "authorization"
        if (passed.size != headers.size - 1 || !passedHeaders.containsAll(passed.keys)) return null
        if (route in inboxRoutes) {
            val call = InboxCall.entries.single { it.path == route.path }
            return inbox?.allow(call, body)
        }
        if (route.host == DROPBOX_CONTENT && route.path.last() == "download") {
            val path = passed.downloadPath()
            if (path != null && path.inboxRef()) {
                val ticket = inbox?.ticket(download = true) ?: return null
                return Allowed(DROPBOX, mapOf("dropbox-api-arg" to """{"path":"$path"}"""), null, ticket)
            }
        }
        return Allowed(route.provider, passed, body)
    }

    private fun routeOf(method: String, url: String, routes: List<Route>): Route? {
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
}
