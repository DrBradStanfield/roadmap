package com.drstanfield.healthroadmap.cloud

import android.content.Intent
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender

internal class OneDriveRecord(var record: String) : HttpSender, GoogleAuthorization {
    val hints = mutableListOf<String?>()
    var before: suspend (HttpRequest) -> HttpReply? = { null }
    var ask: suspend (String?) -> Authorization = { hint ->
        if (hint == "hint") token() else Authorization.Consent { error("unused") }
    }

    override suspend fun authorize(hint: String?, rejected: String?): Authorization {
        hints += hint
        return ask(hint)
    }

    override fun returned(data: Intent) = token()

    private fun token() = Authorization.Token("short", listOf(BuildConfig.GOOGLE_DRIVE_SCOPE))

    private var version = 1

    @Synchronized
    private fun reply(request: HttpRequest) = when {
        request.url.contains("/about?") -> said(200, """{"user":{"permissionId":"first","emailAddress":"hint"}}""")
        request.url.contains("/files?q=") -> if ("health-roadmap.json" in request.url) {
            said(200, """{"files":[{"id":"record"}]}""")
        } else said(200, """{"files":[]}""")
        request.method == "PATCH" && "/files/record?" in request.url -> {
            record = checkNotNull(request.body).decodeToString()
            version++
            said(200, """{"id":"record","version":"$version"}""")
        }
        request.url.endsWith("/record?fields=version") -> said(200, """{"version":"$version"}""")
        request.url.endsWith("/record?alt=media") -> said(200, record)
        else -> said(404)
    }

    override suspend fun send(request: HttpRequest) = before(request) ?: reply(request)
}
