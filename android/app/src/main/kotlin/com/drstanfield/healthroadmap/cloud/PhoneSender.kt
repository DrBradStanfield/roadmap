package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.InboxFence
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.ProtocolException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.cert.CertificateException
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink

class PhoneSender internal constructor(readMillis: Int = 60_000, private val address: (URL) -> URL = { it }) : HttpSender {
    internal val client = OkHttpClient.Builder()
        .connectTimeout(CONNECT_MILLIS.toLong(), TimeUnit.MILLISECONDS)
        .readTimeout(readMillis.toLong(), TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        // OkHttp can try another address before this point. GET has no body to mark one-shot.
        .addNetworkInterceptor { chain ->
            val request = chain.request()
            if (request.tag(Semaphore::class.java)?.tryAcquire() != true) throw ProtocolException()
            if (request.tag(InboxFence.Ticket::class.java)?.live() == false) throw ProtocolException()
            chain.proceed(request)
        }
        .build()

    override suspend fun send(request: HttpRequest): HttpReply = suspendCancellableCoroutine { waiting ->
        Dispatchers.IO.asExecutor().execute {
            val reply = try {
                val call = client.newCall(request.build())
                waiting.invokeOnCancellation { call.cancel() }
                call.execute().use { response ->
                    val headers = response.headers.toMultimap().mapValues { it.value.joinToString(", ") }
                    HttpReply.Answered(response.code, response.message, headers, response.body?.bytes() ?: ByteArray(0))
                }
            } catch (error: Exception) {
                HttpReply.Unreached(codeOf(error))
            }
            waiting.resume(reply)
        }
    }

    private fun HttpRequest.build(): Request {
        val request = Request.Builder().url(address(URL(url))).header("User-Agent", "HealthRoadmap")
        for ((name, value) in headers) if (!name.equals("content-length", ignoreCase = true)) request.header(name, value)
        val bytes = body ?: ByteArray(0)
        val upload = if (method == "GET") null else object : RequestBody() {
            override fun contentType() = null
            override fun contentLength() = bytes.size.toLong()
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) { sink.write(bytes) }
        }
        ticket?.let { request.tag(InboxFence.Ticket::class.java, it) }
        return request.tag(Semaphore::class.java, Semaphore(1)).method(method, upload).build()
    }

    internal companion object {
        private const val CONNECT_MILLIS = 15_000

        /** The iPhone's NSURLErrorDomain codes (ios/engine/cloud-adapters.ts). A phone with no network finds no host. */
        fun codeOf(error: Exception): Int = when (error) {
            is SocketTimeoutException -> -1001
            is UnknownHostException -> -1003
            is ConnectException, is NoRouteToHostException -> -1004
            is SSLPeerUnverifiedException -> -1202
            is SSLException -> if (generateSequence<Throwable>(error) { it.cause }.any { it is CertificateException }) -1202 else -1200
            is IOException -> -1005
            else -> 0
        }
    }
}
