package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.health.InlineRun
import com.drstanfield.healthroadmap.health.inlinePattern
import com.drstanfield.healthroadmap.health.inlineRuns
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

    private fun link(key: String) = table.getValue("links").jsonObject.getValue(key).jsonPrimitive.content
    private val tokens by lazy { Regex(link("token")) }
    private val https by lazy { Regex(link("https")) }
    private val address by lazy { Regex(link("email")) }

    private val inline by lazy { inlinePattern("(${tokens.pattern})") }

    /** A star between two digits is a lab unit (10*3/uL), never emphasis (US-14 AC19). Code keeps its own. */
    private val units = Regex("""(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|([0-9])\*(?=[0-9])""")

    fun answer(text: String, show: (InlineRun, String?) -> Unit) {
        val kept = text.replace(units) { found -> found.groups[2]?.let { "${it.value}\\*" } ?: found.value }
        for (run in inlineRuns(kept, pattern = inline)) {
            val token = if (run.code) null else tokens.matchEntire(run.text)
            if (token == null) {
                show(run, null)
                continue
            }
            val written = token.value.trimEnd { it in link("punctuation") }
            val label = token.groups[1]?.value ?: written
            val mail = link("mail") + label
            val target = token.groups[2]?.value ?: if (https.matches(label)) label else mail
            val url = target.takeIf { https.matches(it) || it == mail && address.matches(label) }
            if (token.groups[1] != null) inlineRuns(label, run).forEach { show(it, url) }
            else {
                show(run.copy(text = written), url)
                if (written != token.value) show(run.copy(text = token.value.drop(written.length)), null)
            }
        }
    }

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
