package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.entry.Unprinted
import java.util.UUID
import kotlinx.serialization.json.*

internal class Question(
    val message: String,
    val conversation: UUID = UUID.randomUUID(),
    val finished: List<ChatMessage> = emptyList(),
) : Unprinted()

internal class ChatTable(text: String) {
    private val table = Json.parseToJsonElement(text).jsonObject
    private val keys = table.getValue("keys").jsonArray.map { it.jsonPrimitive.content }.toSet()

    val uploadConsent get() = table.getValue("uploadConsent").jsonObject

    fun words(key: String) = table.getValue("words").jsonObject.getValue(key).jsonPrimitive.content

    fun body(question: Question, summary: String?): ByteArray {
        if (summary == null || summary.toByteArray().size > table.getValue("contextBytes").jsonPrimitive.int)
            throw Refusal("context")
        val whole = runCatching { Json.parseToJsonElement(summary).jsonObject }.getOrNull()
        if (whole == null || (whole["unitSystem"] as? JsonPrimitive)?.isString != true) throw Refusal("context")
        val history = question.finished.takeLast(table.getValue("historyMessages").jsonPrimitive.int)
        val message = ChatLimits.edit(question.message.trim()).text
        if (message.isBlank()) throw Refusal(GateReason.BadRequest.name)
        return buildJsonObject {
            put("message", message)
            put("conversationId", question.conversation.toString())
            put("guestInputs", JsonObject(whole.filterKeys { it in keys }))
            putJsonArray("history") {
                for (turn in history) addJsonObject {
                    put("role", turn.role)
                    put("content", turn.content)
                }
            }
            put("stream", true)
            put("edits", 1)
        }.toString().toByteArray().also {
            if (it.size > table.getValue("bodyBytes").jsonPrimitive.int) throw Refusal(GateReason.BadRequest.name)
        }
    }
}
