package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A Dropbox in memory that keeps the revision rules of `/2/files/upload`. */
internal class FakeDropbox : HttpSender {
    class Kept(val rev: String, val bytes: ByteArray)

    val files = mutableMapOf<String, Kept>()
    val sent = mutableListOf<HttpRequest>()
    private var revs = 0

    /** Runs before a request is answered. Its answer, when it gives one, is the reply. */
    @Volatile var before: suspend (HttpRequest) -> HttpReply? = { null }

    val record get() = files["/health-roadmap.json"]?.bytes?.decodeToString()

    override suspend fun send(request: HttpRequest): HttpReply {
        synchronized(this) { sent += request }
        return before(request) ?: synchronized(this) { answer(request) }
    }

    fun answer(request: HttpRequest): HttpReply.Answered {
        val arg = Json.parseToJsonElement(request.headers.entries.single { it.key.equals("dropbox-api-arg", ignoreCase = true) }.value).jsonObject
        val path = arg.getValue("path").jsonPrimitive.content
        val kept = files[path]
        if (request.url.endsWith("/download")) {
            return if (kept == null) refused("path/not_found/") else HttpReply.Answered(200, "OK", mapOf("dropbox-api-result" to """{"rev":"${kept.rev}"}"""), kept.bytes)
        }
        val mode = arg.getValue("mode").jsonObject
        val lands = when (mode.getValue(".tag").jsonPrimitive.content) {
            "add" -> kept == null
            "update" -> kept?.rev == mode.getValue("update").jsonPrimitive.content
            else -> true
        }
        if (!lands) return refused("path/conflict/file/")
        val rev = "rev${++revs}"
        files[path] = Kept(rev, request.body!!)
        return HttpReply.Answered(200, "OK", emptyMap(), """{"rev":"$rev"}""".encodeToByteArray())
    }

    private fun refused(why: String) = HttpReply.Answered(409, "Conflict", emptyMap(), """{"error_summary":"$why"}""".encodeToByteArray())
}
