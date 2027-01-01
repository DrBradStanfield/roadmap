package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.entry.Unprinted
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.*

internal sealed class ChatReply : Unprinted() {
    data class Status(val text: String) : ChatReply()
    data class Text(val text: String) : ChatReply()
    data class Sources(val titles: List<String>) : ChatReply()
    object Thinking : ChatReply()
    object CutOff : ChatReply()
    data class Done(val content: String?, val isFallback: Boolean, val edits: JsonArray?) : ChatReply()
    // A missing error uses the generic failure in ChatModels.swift:41.
    data class Failed(val error: String?, val isFallback: Boolean) : ChatReply()

    companion object {
        fun parse(lines: Sequence<String>): Sequence<ChatReply> = sequence {
            for (line in lines) {
                val reply = parseLine(line) ?: continue
                yield(reply)
                if (reply is Done || reply is Failed) return@sequence
            }
            yield(CutOff)
        }

        private fun JsonElement?.string() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

        fun parseLine(line: String, single: Boolean = true): ChatReply? {
            val row = try {
                Json.parseToJsonElement(line) as? JsonObject ?: return null
            } catch (_: SerializationException) {
                return null
            }
            fun flag(key: String) = row[key] == JsonPrimitive(true)
            val type = row["type"].string() ?: if (single && "success" in row) "done" else return null
            return when (type) {
                "status" -> Status(row["text"].string().orEmpty())
                "text" -> Text(row["text"].string().orEmpty())
                "thinking" -> Thinking
                "sources" -> Sources((row["titles"] as? JsonArray).orEmpty().mapNotNull { it.string() })
                "done" -> if (flag("success")) {
                    Done(row["content"].string(), flag("isFallback"), (row["proposedEdits"] as? JsonArray)?.takeIf { it.isNotEmpty() })
                } else Failed(row["error"].string(), flag("isFallback"))
                else -> null
            }
        }
    }
}
