package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.chat.ChatThreadRead.Event as Read
import com.drstanfield.healthroadmap.chat.ChatTurn.Event as Turn
import com.drstanfield.healthroadmap.health.InlineRun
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

    @Test fun links() {
        val chat = ChatTable(checkNotNull(javaClass.getResource("/shared-chat.json")).readText())
        for (row in table("link", 20, "3a25ed2f24f134c41fba515d44297dd0ba604b35cf3f26a09ddf5af2ca271f69")) {
            val links = mutableListOf<String>()
            val shown = buildString {
                chat.answer(row.field("text")) { run, target ->
                    append(run.text)
                    target?.let { links += it }
                }
            }
            row["shown"]?.let { assertEquals(it.jsonPrimitive.content, shown) }
            assertEquals(row.getValue("ios").jsonArray.map { it.jsonPrimitive.content }, links)
        }
    }

    // US-84
    @Test fun answerWords() {
        val chat = ChatTable(checkNotNull(javaClass.getResource("/shared-chat.json")).readText())
        val runs = mutableListOf<InlineRun>()
        chat.answer("**Call** [*here*](tel:123) or `write` to **a@example.org**.") { run, _ -> runs += run }
        assertEquals("Call here or write to a@example.org.", runs.joinToString("") { it.text })
        assertTrue(runs.single { it.text == "Call" }.bold)
        assertTrue(runs.single { it.text == "here" }.italic)
        assertTrue(runs.single { it.text == "write" }.code)
        assertTrue(runs.single { it.text == "a@example.org" }.bold)
    }

    // US-14 AC19, the words of ChatLinkTests.swift
    @Test fun aLabUnitKeepsItsStar() {
        val chat = ChatTable(checkNotNull(javaClass.getResource("/shared-chat.json")).readText())
        val shown = buildString { chat.answer("White cells 6.1 10*3/uL, platelets 250 10*9/L, *high*, `10*3`") { run, _ -> append(run.text) } }
        assertEquals("White cells 6.1 10*3/uL, platelets 250 10*9/L, high, 10*3", shown)
    }

    @Test fun doubleStarsNeedAUnitSlashUS14AC19() {
        val chat = ChatTable(checkNotNull(javaClass.getResource("/shared-chat.json")).readText())
        val runs = mutableListOf<InlineRun>()
        chat.answer("10**9/L and 10**12 /L, **Ward 10**3, `10**9/L`") { run, _ -> runs += run }
        assertEquals("10**9/L and 10**12 /L, Ward 103, 10**9/L", runs.joinToString("") { it.text })
        assertEquals("Ward 10", runs.single { it.bold }.text)
        assertEquals("10**9/L", runs.single { it.code }.text)
    }

    @Test fun places() {
        val places = listOf(ChatPlace.Health, ChatPlace.Conversation, ChatPlace.Menu, ChatPlace.History)
        val rows = listOf(listOf(0, 1, 0, 0), listOf(0, 1, 2, 3), listOf(0, 1, 2, 2), listOf(0, 1, 3, 3))
        for ((i, place) in places.withIndex()) {
            assertEquals(rows[i].map { places[it] }, ChatPlace.Tap.entries.map(place::transition))
        }
    }

    @Test fun sharing() {
        for (action in Sharing.Action.entries) {
            val busy = Sharing.Checking(action)
            val failed = Sharing.Failed(action)
            assertEquals(Sharing.Ask, busy.completed(Result.success(false)))
            assertEquals(Sharing.Agreed, busy.completed(Result.success(true)))
            assertEquals(failed, busy.completed(Result.failure(IllegalStateException())))
            for (tap in Sharing.Action.entries) {
                assertEquals(busy, busy.transition(tap))
                assertEquals(if (tap == action) busy else failed, failed.transition(tap))
                assertEquals(if (tap == Sharing.Action.Agree) Sharing.Checking(tap) else Sharing.Ask, Sharing.Ask.transition(tap))
                assertEquals(if (tap == Sharing.Action.Withdraw) Sharing.Checking(tap) else Sharing.Agreed, Sharing.Agreed.transition(tap))
            }
        }
    }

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
