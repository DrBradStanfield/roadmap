package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.cert.CertificateException
import javax.net.ssl.SSLException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine

/** Sends one request once. The app sets no cookie handler and no cache. */
class PhoneSender internal constructor(private val readMillis: Int = 60_000, private val open: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection }) : HttpSender {

    /** A caller that is cancelled gets no answer, and its request is not sent or is cut off. */
    override suspend fun send(request: HttpRequest): HttpReply = suspendCancellableCoroutine { waiting ->
        val threads = Dispatchers.IO.asExecutor()
        threads.execute {
            val reply = try {
                val connection = open(URL(request.url))
                waiting.invokeOnCancellation { threads.execute(connection::disconnect) }
                if (waiting.isActive) connection.exchange(request) else null
            } catch (error: Exception) {
                HttpReply.Unreached(codeOf(error))
            }
            reply?.let(waiting::resume)
        }
    }

    private fun HttpURLConnection.exchange(request: HttpRequest): HttpReply {
        requestMethod = request.method
        instanceFollowRedirects = false
        useCaches = false
        connectTimeout = CONNECT_MILLIS
        readTimeout = readMillis
        setRequestProperty("User-Agent", "HealthRoadmap")
        for ((name, value) in request.headers) if (!name.equals("content-length", ignoreCase = true)) setRequestProperty(name, value)
        try {
            if (request.method != "GET") {
                val body = request.body ?: ByteArray(0)
                doOutput = true
                // A body of fixed length is never kept, so the system cannot send it a second time when a connection breaks.
                setFixedLengthStreamingMode(body.size)
                outputStream.use { it.write(body) }
            }
            val status = responseCode
            val headers = headerFields.entries.mapNotNull { (name, values) -> name?.lowercase()?.to(values.joinToString(", ")) }.toMap()
            val bytes = (if (status >= 400) errorStream else inputStream)?.use { it.readBytes() } ?: ByteArray(0)
            return HttpReply.Answered(status, responseMessage.orEmpty(), headers, bytes)
        } catch (error: Exception) {
            disconnect()
            throw error
        }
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
