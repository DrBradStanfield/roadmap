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
import okhttp3.Response
import okio.BufferedSink

internal const val EDUCATION = "https://health-tool-edu.fly.dev"

internal enum class Route(val path: String) {
    Challenge("/api/android/v1/attest/challenge"),
    Register("/api/android/v1/attest/register"),
    Chat("/api/android/v1/chat");

    val url get() = "$EDUCATION$path"
}

internal class Refusal(val word: String) : Exception()

internal interface ChatPost {
    suspend fun <T> post(route: Route, bytes: ByteArray, headers: Map<String, String>,
                         read: (Int, String?, BufferedReader) -> T): T
}

internal class EducationPost(private val http: OkHttpClient = client) : ChatPost {
    companion object {
        internal val client = OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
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
    }

    override suspend fun <T> post(route: Route, bytes: ByteArray, headers: Map<String, String>,
                                  read: (Int, String?, BufferedReader) -> T): T =
        suspendCancellableCoroutine { waiting ->
            val call = http.newCall(request(route, bytes, headers))
            waiting.invokeOnCancellation { call.cancel() }
            waiting.resumeWith(runCatching {
                try {
                    call.execute().use { response -> response.consume(read) }
                } catch (_: SocketTimeoutException) {
                    throw Refusal("timeout")
                } catch (_: IOException) {
                    throw Refusal("network")
                }
            })
        }

    private fun <T> Response.consume(read: (Int, String?, BufferedReader) -> T): T {
        val stream = checkNotNull(body)
        return try {
            read(code, stream.contentType()?.subtype, stream.byteStream().bufferedReader())
        } catch (timeout: SocketTimeoutException) {
            throw timeout
        } catch (failure: IOException) {
            if (code == 200) throw Refusal("cut")
            throw failure
        }
    }
}
