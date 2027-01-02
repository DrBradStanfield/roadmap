package com.drstanfield.healthroadmap.cloud

import android.content.Intent
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender

/** A Drive file id holds no dot, so it is never the file's name. */
internal const val DAYS = "days"

internal class OneDriveRecord(initial: String) : HttpSender, GoogleAuthorization {
    val hints = java.util.Collections.synchronizedList(mutableListOf<String?>())
    @Volatile var before: suspend (HttpRequest) -> HttpReply? = { null }
    var ask: suspend (String?) -> Authorization = { hint ->
        if (hint == "hint") token() else Authorization.Consent { error("unused") }
    }

    override suspend fun authorize(hint: String?, rejected: String?, use: AuthorizationUse): Authorization {
        hints += hint
        return ask(hint)
    }

    override fun returned(data: Intent) = token()

    private fun token() = Authorization.Token("short", listOf(BuildConfig.GOOGLE_DRIVE_SCOPE))

    val copies = java.util.concurrent.ConcurrentHashMap<String, String>()
    val record get() = copies.getValue("record")
    private var version = 1

    init {
        if (initial.isNotEmpty()) copies["record"] = initial
    }

    private fun said(status: Int, body: String = "") = HttpReply.Answered(status, "", emptyMap(), body.encodeToByteArray())

    @Synchronized
    fun reply(request: HttpRequest): HttpReply.Answered {
        val url = request.url
        val id = url.substringBefore('?').substringAfterLast('/')
        return when {
            "/about?" in url -> said(200, """{"user":{"permissionId":"first","emailAddress":"hint"}}""")
            "/files?q=" in url -> {
                val ids = when {
                    "health-roadmap.json" in url -> copies.keys.filter { it != DAYS }
                    "apple-health.json" in url -> copies.keys.filter { it == DAYS }
                    "google-apps.folder" in url -> listOf("folder")
                    else -> emptyList()
                }
                said(200, ids.joinToString(",", """{"files":[""", "]}") { """{"id":"$it"}""" })
            }
            request.method == "POST" && "uploadType=multipart" in url -> {
                val body = checkNotNull(request.body).decodeToString()
                if ("health-roadmap.json" !in body) return said(404)
                val created = if (copies.isEmpty()) "record" else "record${copies.size}"
                copies[created] = body.substringAfterLast("\r\n\r\n").substringBefore("\r\n--")
                said(200, """{"id":"$created","version":"$version"}""")
            }
            id !in copies.keys -> said(404)
            request.method == "PATCH" -> {
                copies[id] = checkNotNull(request.body).decodeToString()
                version++
                said(200, """{"id":"$id","version":"$version"}""")
            }
            url.endsWith("?fields=version") -> said(200, """{"version":"$version"}""")
            url.endsWith("?alt=media") -> said(200, copies.getValue(id))
            else -> said(404)
        }
    }

    override suspend fun send(request: HttpRequest) = before(request) ?: reply(request)
}
