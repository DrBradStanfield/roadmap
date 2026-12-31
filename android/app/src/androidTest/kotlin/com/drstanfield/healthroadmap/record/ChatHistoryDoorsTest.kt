package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.chat.ChatReply
import com.drstanfield.healthroadmap.chat.Question
import com.drstanfield.healthroadmap.chat.StoredChats
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.valueOrNull
import java.io.File
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

/** US-84 */
class ChatHistoryDoorsTest {
    private val stage = StoreStage("chat-doors").apply { record.writeText(StoreStage.sample) }
    private val chat = File(stage.folder, "chat-history.json")
    private val done = ChatReply.Done("answer", false, null)

    @After fun leave() { stage.clear() }

    @Test fun capDeleteAndEraseLeaveOnlyTombstones() = runBlocking {
        val store = stage.store()
        store.opened()
        val book = StoredChats(store)
        assertTrue(book.list(0)!!.isEmpty())
        val questions = List(51) { Question("question $it") }
        for (question in questions) assertTrue(book.record(0, question, done, "partial"))
        val ids = questions.map { it.conversation.toString() }
        assertEquals(ids.drop(1).reversed(), book.list(0)!!.map { it.id })
        assertEquals(listOf("question 50", "answer"), book.messages(0, ids.last())!!.map { it.content })
        assertTrue(book.delete(0, ids.last()))
        assertFalse(book.record(0, questions.last(), done, ""))
        assertEquals(setOf(ids.first(), ids.last()), tombstones())
        assertEquals(Erase.Finished(EraseOutcome.Deleted), store.erases())
        assertNull(book.list(0))
        assertTrue(book.list(1)!!.isEmpty())
        assertTrue(tombstones().containsAll(ids))
    }

    private fun tombstones(): Set<String> {
        val rows = Json.parseToJsonElement(chat.readText()).jsonObject.getValue("conversations").jsonArray
        return rows.map { it.jsonObject }.filter { it["deleted"] == JsonPrimitive(true) }.map {
            assertEquals(JsonPrimitive(""), it["title"])
            assertTrue(it.getValue("messages").jsonArray.isEmpty())
            it.getValue("id").jsonPrimitive.content
        }.toSet()
    }

    @Test fun unreadableHistoryIsRemovedOnlyByErase() = runBlocking {
        val store = stage.store()
        store.opened()
        val book = StoredChats(store)
        val client = EngineClient(StoreStage.engine, RecordFile(stage.folder).deviceId()!!)
        val invalid = "{"
        assertFalse(client.erase(stage.record.readText(), Instant.now(), invalid).valueOrNull()!!.chatErased)
        chat.writeText(invalid)
        assertNull(book.list(0))
        assertFalse(book.record(0, Question("question"), done, ""))
        assertFalse(book.delete(0, "id"))
        assertEquals(invalid, chat.readText())
        assertEquals(Erase.Finished(EraseOutcome.Deleted), store.erases())
        assertFalse(chat.exists())
    }

    @Test fun partialFailureReportsAndRetriesOnOpen() = runBlocking {
        val store = stage.store()
        store.opened()
        val book = StoredChats(store)
        assertTrue(book.record(0, Question("question"), done, ""))
        stage.disk.chatFails = true
        assertEquals(Erase.Finished(EraseOutcome.ChatPending), store.erases())
        assertNull(book.list(1))
        stage.disk.chatFails = false
        val reopened = stage.store()
        reopened.opened()
        assertTrue(StoredChats(reopened).list(0)!!.isEmpty())
        assertEquals(1, tombstones().size)
    }
}
