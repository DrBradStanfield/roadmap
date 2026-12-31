package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatConversation
import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.bridge.ChatRecorded
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.record.Eraser
import com.drstanfield.healthroadmap.record.RecordFile
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

internal class ChatHistory(
    private val file: RecordFile,
    private val eraser: Eraser,
    private val call: suspend (EngineDoor, String?, String?) -> String?,
) {
    @Serializable
    private class Answer<T>(val value: T)

    private val reader = Json { ignoreUnknownKeys = true }

    private suspend inline fun <reified T> read(at: Long, door: EngineDoor, id: String?): T? {
        if (!eraser.accepts(at)) return null
        val text = call(door, file.history(), id) ?: return null
        return reader.decodeFromString<Answer<T>>(text).value.takeIf { eraser.accepts(at) }
    }

    suspend fun list(at: Long): List<ChatConversation>? = read(at, EngineDoor.CHAT_LIST_JSON, null)

    suspend fun messages(at: Long, id: String): List<ChatMessage>? = read(at, EngineDoor.CHAT_MESSAGES_JSON, id)

    suspend fun delete(at: Long, id: String) = write(at, EngineDoor.CHAT_DELETE_JSON, id)

    suspend fun record(at: Long, question: Question, done: ChatReply.Done, streamed: String) =
        write(at, EngineDoor.CHAT_RECORD_EXCHANGE_JSON, buildJsonObject {
            put("conversationId", question.conversation.toString())
            put("isNew", question.finished.isEmpty())
            put("userText", question.message)
            put("assistantText", done.content ?: streamed)
            put("isFallback", done.isFallback)
        }.toString())

    private suspend fun write(at: Long, door: EngineDoor, arg: String): Boolean {
        if (!eraser.accepts(at)) return false
        val before = file.history()
        if (before == null && door == EngineDoor.CHAT_DELETE_JSON) return false
        val text = call(door, before, arg) ?: return false
        val next = reader.decodeFromString<ChatRecorded>(text)
        if (door == EngineDoor.CHAT_RECORD_EXCHANGE_JSON && next.saved != true) return false
        return eraser.accepts(at) && file.keepHistory(before, next.value, eraser, at)
    }
}
