package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.chat.ChatThreadRead.Event as Read
import com.drstanfield.healthroadmap.chat.ChatTurn.Event as Turn
import java.security.MessageDigest
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ChatTableTest {
    private fun table(name: String, count: Int, hash: String): List<JsonObject> {
        val bytes = checkNotNull(javaClass.getResourceAsStream("/chat-$name-cases.json")).use { it.readBytes() }
        assertEquals(hash, MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) })
        val data = Json.parseToJsonElement(bytes.decodeToString())
        val rows = if (data is JsonArray) data else data.jsonObject.getValue("cases").jsonArray
        assertEquals(count, rows.size)
        return rows.map { it.jsonObject }
    }

    private fun JsonObject.field(key: String) = getValue(key).jsonPrimitive.content
    private fun turn(row: JsonObject) = ChatTurn(
        ChatTurn.Phase.valueOf(row.field("phase").replaceFirstChar { it.uppercase() }), row.field("turn").toLong()
    )

    @Test fun turns() {
        for (row in table("phone-turn", 75, "d3f548237b5818c0f7b325cc290ebeb568b245f390d7ef56627684b31f83b91f")) {
            val state = turn(row.getValue("state").jsonObject)
            val e = row.getValue("event").jsonObject
            fun number() = e.field("turn").toLong()
            val event = when (e.field("type")) {
                "send" -> Turn.Send
                "stop" -> Turn.Stop
                "erase" -> Turn.Erase
                "delta" -> Turn.Delta(number())
                "answered" -> Turn.Answered(number())
                "done" -> Turn.Done(number())
                "failed" -> Turn.Failed(number())
                else -> error("event")
            }
            assertEquals(turn(row.getValue("next").jsonObject), state.transition(event))
        }
    }

    private fun read(row: JsonObject): ChatThreadRead {
        val attempt = row.field("attempt").toLong()
        return when (row.field("phase")) {
            "ready" -> ChatThreadRead.Ready(attempt)
            "loading" -> ChatThreadRead.Loading(row.field("id"), attempt)
            "failed" -> ChatThreadRead.Failed(row.field("id"), attempt)
            else -> error("phase")
        }
    }

    @Test fun reads() {
        for (row in table("thread-read", 27, "97592f9354d46f58efb584050f1b9e5db3ec39d0464b993c2f205f68b0058d34")) {
            val state = read(row.getValue("state").jsonObject)
            val e = row.getValue("event").jsonObject
            val event = when (e.field("type")) {
                "open" -> Read.Open(e.field("id"))
                "leave" -> Read.Leave
                "loaded" -> Read.Loaded(e.field("attempt").toLong())
                "unreadable" -> Read.Unreadable(e.field("attempt").toLong())
                else -> error("event")
            }
            assertEquals(state is ChatThreadRead.Ready, state.canAsk)
            assertEquals(read(row.getValue("next").jsonObject), state.transition(event))
        }
    }

    @Test fun follow() {
        for (row in table("follow", 56, "18144fe4922c2505b7e3e2cfe5172558deb4f164826796955fecac9b6cc9590c")) {
            fun state(key: String) = ChatFollow.valueOf(row.field(key).replaceFirstChar { it.uppercase() })
            val e = row.getValue("event").jsonObject
            val type = e.field("type")
            val event = if (type == "toLatest") ChatFollow.Event.ToLatest else
                ChatFollow.Event.Moved(ChatFollow.Move.valueOf(type.replaceFirstChar { it.uppercase() }), e.field("fromEnd").toDouble())
            assertEquals(state("next"), state("state").transition(event))
        }
    }
}
