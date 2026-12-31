package com.drstanfield.healthroadmap.chat

import java.io.BufferedReader
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink

internal enum class Route(val path: String) {
    Challenge("/api/android/v1/attest/challenge"),
    Register("/api/android/v1/attest/register"),
    Chat("/api/android/v1/chat");

    val url get() = "https://health-tool-edu.fly.dev$path"
}

internal class Refusal(val word: String) : Exception()

internal interface ChatPost {
    suspend fun <T> post(route: Route, bytes: ByteArray, headers: Map<String, String>,
                         read: (Int, String?, BufferedReader) -> T): T
}

internal object EducationPost : ChatPost {
    internal val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    internal fun request(route: Route, bytes: ByteArray, headers: Map<String, String>): Request {
        val body = object : RequestBody() {
            override fun contentType() = "application/json".toMediaType()
            override fun contentLength() = bytes.size.toLong()
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
        }
        return Request.Builder().url(route.url).post(body).apply {
            headers.forEach { (name, value) -> header(name, value) }
        }.build()
    }

    override suspend fun <T> post(route: Route, bytes: ByteArray, headers: Map<String, String>,
                                  read: (Int, String?, BufferedReader) -> T): T =
        suspendCancellableCoroutine { waiting ->
            val call = client.newCall(request(route, bytes, headers))
            waiting.invokeOnCancellation { call.cancel() }
            waiting.resumeWith(runCatching {
                try {
                    call.execute().use { response ->
                        val body = checkNotNull(response.body)
                        read(response.code, body.contentType()?.subtype, body.byteStream().bufferedReader())
                    }
                } catch (_: SocketTimeoutException) {
                    throw Refusal("timeout")
                } catch (_: IOException) {
                    throw Refusal("network")
                }
            })
        }
}
