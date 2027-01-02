package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.InboxAnswer
import com.drstanfield.healthroadmap.bridge.UploadFlags
import com.drstanfield.healthroadmap.chat.InboxRequest
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.record.InboxFile
import java.security.MessageDigest
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

internal class InboxSetup(
    val file: InboxFile, val fence: InboxFence, val account: () -> String?,
    val agreed: () -> Boolean, val reader: InboxReader,
    val publish: (InboxAnswer?) -> Unit = {},
)

internal class InboxDelivery(val answer: InboxAnswer, val originals: Map<String, UploadFile>)

internal class InboxPort(
    private val setup: InboxSetup, private val scope: CoroutineScope,
    private val done: suspend (Long, List<Any?>) -> Unit,
) {
    private val json = Json { ignoreUnknownKeys = true }
    private class Read(val callback: Long, val job: Job)
    private val reads = mutableMapOf<String, Read>()
    private val held = mutableMapOf<String, UploadFile>()
    @Volatile var view: InboxAnswer? = null
        private set

    fun deliver(result: EngineResult<DoorAnswer>): InboxDelivery? {
        val answer = result.read(InboxAnswer.serializer()).valueOrNull() ?: return null
        val originals = if (answer.review == null) emptyMap() else held.toMap().also { held.clear() }
        setup.publish(answer)
        return InboxDelivery(answer, originals)
    }

    fun answer(text: String, bytes: ByteArray?, callback: Long?): String = try {
        val request = Json.parseToJsonElement(text).jsonObject
        buildJsonObject {
            when (request.text("kind")) {
                "account" -> put("account", setup.account())
                "folders" -> put("folders", true)
                "agreed" -> put("agreed", setup.agreed())
                "load" -> put("text", setup.file.load())
                "save" -> {
                    check(setup.fence.ticket(download = true) != null)
                    setup.file.save(request.text("text"))
                }
                "remove" -> setup.file.remove()
                "hash" -> put("hash", MessageDigest.getInstance("SHA-256").digest(checkNotNull(bytes)).toHexString())
                "original" -> hold(request, checkNotNull(bytes))
                "forget" -> {
                    held.clear()
                    setup.publish(null)
                }
                "read" -> read(request, checkNotNull(bytes), checkNotNull(callback))
                "cancelRead" -> reads.remove(request.text("id"))?.job?.cancel()
                "view" -> view = json.decodeFromJsonElement<InboxAnswer>(request.getValue("answer")).also(setup.publish)
                "usage" -> Unit
                else -> error("kind")
            }
        }.toString()
    } catch (_: Exception) {
        """{"error":true}"""
    }

    private fun hold(request: JsonObject, data: ByteArray) {
        held[request.text("id")] = object : UploadFile {
            override val name = request.text("name")
            override val type = request.text("mimeType")
            override val length = data.size.toLong()
            override fun bytes() = data.inputStream()
        }
    }

    private fun read(request: JsonObject, bytes: ByteArray, callback: Long) {
        val id = request.text("id")
        val name = request.text("name")
        val limit = request.getValue("timeoutMs").jsonPrimitive.long
        val flags = json.decodeFromJsonElement<UploadFlags>(request.getValue("flags"))
        val ticket = checkNotNull(setup.fence.ticket(download = true))
        reads[id] = Read(callback, scope.launch {
            val answer = try {
                withContext(Dispatchers.IO) {
                    setup.reader.read(name, bytes, flags, InboxRequest(limit, ticket::live))
                }
            } catch (_: Exception) {
                currentCoroutineContext().ensureActive()
                droppedRead()
            }
            if (reads.remove(id) != null) done(callback, listOf(answer.toString()))
        })
    }

    fun retire() {
        held.clear()
        reads.clear()
        view = null
    }

    fun hidden() {
        for (read in reads.values) {
            read.job.cancel()
            scope.launch { done(read.callback, listOf(droppedRead().toString())) }
        }
        reads.clear()
    }

    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
}
