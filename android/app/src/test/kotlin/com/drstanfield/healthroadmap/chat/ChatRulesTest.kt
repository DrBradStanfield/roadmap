package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.chat.ChatReply.*
import com.drstanfield.healthroadmap.chat.ChatTurn.Phase.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ChatRulesTest {
    @Test fun locksAndVisibility() {
        for (phase in ChatTurn.Phase.entries) {
            val state = ChatTurn(phase, 3)
            assertEquals(phase != Idle, state.busy)
            assertEquals(phase in listOf(Sending, Streaming, Orphaned), state.canStop)
            assertEquals(phase in listOf(Sending, Streaming, Answered), state.shows(3))
            assertFalse(state.shows(2))
        }
    }

    @Test fun cuts() {
        val text = checkNotNull(javaClass.getResource("/shared-constants.json")).readText()
        val chat = Json.parseToJsonElement(text).jsonObject.getValue("chat").jsonObject
        assertEquals(chat.getValue("questionChars").jsonPrimitive.int, ChatLimits.maxChars)
        for (row in chat.getValue("cuts").jsonArray) {
            fun field(key: String) = row.jsonObject.getValue(key).jsonPrimitive.content
            assertEquals(field("kept"), ChatLimits.cut(field("text"), field("max").toInt()))
        }
        val full = "a".repeat(8000)
        assertFalse(ChatLimits.edit(full).cut)
        assertEquals(ChatLimits.Edit(full, true), ChatLimits.edit(full + "b"))
        assertEquals(ChatLimits.Edit(full.dropLast(1), true), ChatLimits.edit(full.dropLast(1) + "😀"))
    }

    private fun replies(vararg lines: String) = ChatReply.parse(lines.asSequence()).toList()

    @Test fun stream() {
        val lines = replies(
            "broken", "[]", "{}", """{"type":"future","success":true}""",
            """{"type":"thinking","text":"hidden"}""", """{"type":"status","text":"busy"}""",
            """{"type":"text","text":"part"}""", """{"type":"sources","titles":["book",7]}""",
            """{"type":"done","success":true,"isFallback":true,"content":"whole","proposedEdits":[{"a":1}]}""",
            """{"type":"text","text":"late"}"""
        )
        val edits = Json.parseToJsonElement("""[{"a":1}]""").jsonArray
        assertEquals(listOf(Thinking, Status("busy"), Text("part"), Sources(listOf("book")), Done("whole", true, edits)), lines)
    }

    @Test fun missingDone() {
        assertEquals(listOf(Text("start"), CutOff), replies("""{"type":"text","text":"start"}"""))
    }

    @Test fun single() {
        assertEquals(listOf(Done("end", false, null)), replies("""{"success":true,"content":"end","proposedEdits":[]}"""))
        assertEquals(listOf(Done(null, false, null)), replies("""{"type":"done","success":true}"""))
        assertEquals(listOf(Failed("oops", true)), replies(
            """{"success":false,"error":"oops","isFallback":true,"content":"discard","proposedEdits":[1]}"""
        ))
        assertEquals(listOf(Failed(null, false)), replies("""{"type":"done"}"""))
    }

    @Test fun refusals() {
        fun check(expected: GateReason, sentence: GateReason.Sentence, vararg reasons: String?) {
            assertEquals(sentence, expected.sentence)
            for (reason in reasons) assertEquals(reason, expected, GateReason.from(reason))
        }
        check(GateReason.TryAgainLater, GateReason.Sentence.Unavailable, "challenge", "status", "storage", "unavailable", "future", null)
        check(GateReason.LimitReached, GateReason.Sentence.DailyLimit, "limit")
        check(GateReason.NewKeyNextTap, GateReason.Sentence.UnsignedRequest, "stale", "unknown", "duplicate")
        check(GateReason.CannotProvePhone, GateReason.Sentence.PhoneProofGap, "attestation", "signature")
        check(GateReason.BadRequest, GateReason.Sentence.BadRequestGap, "headers", "chain", "format", "incomplete", "size")
    }
}
