package com.drstanfield.healthroadmap.engine

import android.content.Context
import com.drstanfield.healthroadmap.bridge.UploadFlags
import com.drstanfield.healthroadmap.chat.ChatLine
import com.drstanfield.healthroadmap.chat.InboxRequest
import com.drstanfield.healthroadmap.chat.LabRead
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.chat.labFailure
import com.drstanfield.healthroadmap.upload.FileRules
import com.drstanfield.healthroadmap.upload.PageWriteFailure
import com.drstanfield.healthroadmap.upload.PhoneUploads
import com.drstanfield.healthroadmap.upload.ReadFailure
import com.drstanfield.healthroadmap.upload.UploadCache
import com.drstanfield.healthroadmap.upload.UploadFiles
import java.io.File
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.*

internal fun interface InboxReader {
    suspend fun read(name: String, bytes: ByteArray, flags: UploadFlags, request: InboxRequest): JsonObject
}

internal class InboxRead(
    private val phone: Context, private val folder: File, private val client: () -> EngineClient,
    private val units: () -> String?,
    private val send: suspend (File, InboxRequest, UploadFile, String, UploadFlags) -> JsonObject =
        { cache, request, pages, system, flags ->
            LabRead(ChatLine(phone, client()), cache, inbox = request).send(pages, system, flags)
        },
) : InboxReader {
    override suspend fun read(name: String, bytes: ByteArray, flags: UploadFlags, request: InboxRequest): JsonObject {
        try {
            val engine = client()
            val rules = FileRules(checkNotNull(engine.uploadRules()))
            val type = rules.listedType(name)
            // The file itself can never be read, so it must not hold up the ones after it.
            if (type == null || bytes.isEmpty() || bytes.size > rules.limits.fileBytes) return unreadable(request)
            UploadCache(phone, rules, folder).use { cache ->
                val source = cache.hold(name, type, true) { it.writeBytes(bytes) }
                val files = PhoneUploads(cache, engine, listOf(source))
                val id = files.picks.keys.single()
                val pages = try {
                    files.convert(id)
                } catch (failure: ReadFailure) {
                    currentCoroutineContext().ensureActive()
                    return if (failure is PageWriteFailure) droppedRead() else unreadable(request)
                }
                currentCoroutineContext().ensureActive()
                return send(cache.root, request, files.pages(id), units() ?: "si", flags).inboxAnswer(pages)
            }
        } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            return droppedRead()
        }
    }
}

private fun unreadable(request: InboxRequest) =
    if (request.allowed()) buildJsonObject { put("failure", "unreadable") } else droppedRead()

internal fun droppedRead() = labFailure("dropped").inboxAnswer(null)

internal fun JsonObject.inboxAnswer(pages: UploadFiles.Pages?) = buildJsonObject {
    if (this@inboxAnswer["type"] == JsonPrimitive("streamEnded")) {
        put("line", this@inboxAnswer.getValue("line"))
        checkNotNull(pages)
        putJsonObject("pages") {
            put("count", pages.count)
            put("truncated", pages.truncated)
        }
    } else for (key in listOf("status", "body", "contentType", "local")) {
        this@inboxAnswer[key]?.let { put(key, it) }
    }
}
