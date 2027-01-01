package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.UploadFlags
import com.drstanfield.healthroadmap.engine.EngineClient.Companion.wire
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.SocketTimeoutException
import java.security.DigestOutputStream
import java.security.MessageDigest
import java.time.Instant
import java.util.concurrent.TimeUnit.SECONDS
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okio.BufferedSink
import okio.source

internal const val LAB_PATH = "/api/android/v1/lab-read"

internal interface UploadFile {
    val name: String
    val type: String
    val length: Long
    fun bytes(): InputStream
}

internal suspend fun UploadFile.stream(write: (ByteArray, Int) -> Unit) = bytes().use { input ->
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    var left = length
    while (true) {
        currentCoroutineContext().ensureActive()
        val n = input.read(buffer)
        if (n < 0) break
        left -= n
        check(left >= 0)
        write(buffer, n)
    }
    check(left == 0L)
}

internal class LabBody(private val file: File) : RequestBody() {
    override fun contentType() = "application/json".toMediaType()
    override fun contentLength() = file.length()
    override fun isOneShot() = true
    override fun writeTo(sink: BufferedSink) { file.source().use { sink.writeAll(it) } }

    // The converter supplies a JSON array of pages.
    suspend fun prepare(pages: UploadFile, units: String, flags: UploadFlags, inbox: Boolean = false): String {
        val fields = buildJsonObject {
            put("unitSystem", units)
            if (inbox) put("inbox", true)
            if (flags.ownDates) put("ownDates", true)
            if (flags.undatedPrev) put("undatedPrev", true)
            if (flags.refusedRows) put("refusedRows", true)
        }
        val digest = MessageDigest.getInstance("SHA-256")
        DigestOutputStream(file.outputStream(), digest).use { out ->
            out.write((fields.toString().dropLast(1) + ",\"pages\":").toByteArray())
            pages.stream { bytes, count -> out.write(bytes, 0, count) }
            out.write('}'.code)
        }
        return digest.digest().toHexString()
    }
}

internal class InboxRequest(val timeoutMs: Long, val allowed: () -> Boolean)

internal class LabRead(
    private val line: ChatLine, private val cache: File,
    private val http: Call.Factory = EducationPost.client.newBuilder().retryOnConnectionFailure(false)
        .readTimeout(600, SECONDS).writeTimeout(600, SECONDS).build(),
    private val inbox: InboxRequest? = null,
) {

    private sealed interface Opened {
        class Failed(val answer: JsonObject) : Opened
        class Stream(val call: Call, val response: Response) : Opened
    }

    suspend fun send(pages: UploadFile, units: String, flags: UploadFlags): JsonObject {
        val allowed = inbox?.allowed ?: line::labsAgreed
        val readLimit = inbox?.timeoutMs ?: 120_000L
        check(allowed())
        val file = File.createTempFile("lab", null, cache)
        var sent: Call? = null
        var received: Response? = null
        try {
            val body = LabBody(file)
            val digest = body.prepare(pages, units, flags, inbox != null)
            val opened: Opened = withTimeout(inbox?.timeoutMs ?: 600_000L) {
                line.openLab(digest, allowed) { headers ->
                    val request = Request.Builder().url(EDUCATION + LAB_PATH)
                        .post(body).apply { headers.forEach { (k, v) -> header(k, v) } }.build()
                    val call = http.newCall(request)
                    sent = call
                    // Cancellation can discard the result before the suspended caller resumes.
                    val response = interruptibleCall(call::cancel) {
                        check(allowed())
                        call.execute().also { received = it }
                    }
                    if (response.code != 200) {
                        // Retire only the key that signed this request, before releasing the signing queue.
                        return@openLab withTimeout(readLimit) {
                            Opened.Failed(interruptibleCall(call::cancel) { read(response) })
                        }
                    }
                    Opened.Stream(call, response)
                }
            }
            return when (opened) {
                is Opened.Failed -> opened.answer
                is Opened.Stream -> withTimeout(readLimit) {
                    interruptibleCall(opened.call::cancel) { read(opened.response) }
                }
            }
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            return labFailure(when (e) {
                is TimeoutCancellationException, is SocketTimeoutException -> "timeout"
                is IOException -> "dropped"
                is Refusal -> when (e.word) {
                    "timeout" -> "timeout"
                    "network" -> "unreachable"
                    GateReason.CannotProvePhone.name -> "cannotAttest"
                    else -> "badAnswer"
                }
                else -> "unreachable"
            })
        } finally {
            sent?.cancel()
            received?.close()
            file.delete()
        }
    }

    private suspend fun <T> interruptibleCall(cancel: () -> Unit, work: () -> T): T =
        suspendCancellableCoroutine { waiting ->
            waiting.invokeOnCancellation { cancel() }
            waiting.resumeWith(runCatching(work))
        }

    private fun read(response: Response) = buildJsonObject {
        val body = checkNotNull(response.body)
        if (response.code == 200) {
            put("type", "streamEnded")
            put("line", lastLabLine(body.source()))
            put("now", Instant.now().wire())
        } else {
            put("type", "sendFailed")
            put("status", response.code)
            put("contentType", response.header("Content-Type"))
            put("body", body.string().also { line.gate(it) })
        }
    }
}

internal fun labFailure(kind: String) = buildJsonObject {
    put("type", "sendFailed")
    put("status", JsonNull)
    put("contentType", JsonNull)
    put("body", JsonNull)
    putJsonObject("local") { put("kind", kind) }
}

internal fun lastLabLine(source: okio.BufferedSource): String? {
    var last: String? = null
    try {
        while (true) {
            val line = source.readUtf8Line()?.removeSuffix("\r") ?: break
            if (line.any { it != ' ' && it != '\t' } && line != """{"accepted":true}""") last = line
        }
    } catch (cut: IOException) {
        if (last == null) throw cut
    }
    return last
}
