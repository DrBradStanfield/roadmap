package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.chat.Apply
import com.drstanfield.healthroadmap.chat.Banner
import com.drstanfield.healthroadmap.chat.ChatEdits
import com.drstanfield.healthroadmap.chat.ChatModel
import com.drstanfield.healthroadmap.chat.ChatReply
import com.drstanfield.healthroadmap.chat.Question
import com.drstanfield.healthroadmap.chat.StoredChats
import com.drstanfield.healthroadmap.chat.Unreadable
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.testText
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.healthconnect.FakeLiveReader
import com.drstanfield.healthroadmap.healthconnect.LiveAccess
import com.drstanfield.healthroadmap.healthconnect.Readings
import java.io.File
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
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

    private fun proposed(part: String = "medications"): JsonArray {
        val cases = Json.parseToJsonElement(testText("chat-edit-cases.json")).jsonObject.getValue("cases").jsonArray
        val row = cases.first { it.jsonObject.getValue("phone").jsonObject.getValue(part).jsonArray.isNotEmpty() }
        val edits = row.jsonObject.getValue("edits").jsonArray
        return if (part == "review") edits else JsonArray(edits.filter { it.jsonObject["kind"] == JsonPrimitive("medication") })
    }

    @Test fun confirmedChangeCanBeUndoneAndOldAnswersCannotWrite() = runBlocking {
        stage.record.delete()
        val store = stage.store()
        assertEquals(SaveResult.Saved, store.create())
        val asked = store.opened().seen
        val book = StoredChats(store)
        val before = stage.disk.recordsWritten
        val taken = book.take(0, asked, proposed())
        val shown = ChatEdits.Ready().transition(taken)
        val saved = shown.banners.single() as Banner.Updated
        assertEquals(before + 1, stage.disk.recordsWritten)
        val writing = shown.transition(Apply(saved)) as ChatEdits.Writing
        assertEquals(SaveResult.Saved, book.apply(0, writing))
        assertEquals(before + 2, stage.disk.recordsWritten)
        assertEquals(Erase.Finished(EraseOutcome.Deleted), store.erases())
        val after = stage.disk.recordsWritten
        assertTrue(book.take(1, asked, proposed()) is Unreadable)
        assertTrue(book.apply(0, writing) is SaveResult.Refused)
        assertEquals(after, stage.disk.recordsWritten)
    }

    @Test fun unconfirmedMedicineNeverShowsAsSaved() = runBlocking {
        stage.record.delete()
        val store = stage.store()
        assertEquals(SaveResult.Saved, store.create())
        stage.disk.folderSyncFails = true
        val taken = StoredChats(store).take(0, store.opened().seen, proposed())
        val shown = ChatEdits.Ready().transition(taken)
        assertTrue(shown.banners.single() is Banner.Problem)
    }

    @Test fun reviewWaitsForSaveAndReopeningNeverReplaysIt() = runBlocking {
        stage.record.delete()
        val store = stage.store()
        assertEquals(SaveResult.Saved, store.create())
        val book = StoredChats(store)
        val question = Question("question")
        val edits = proposed("review")
        assertTrue(book.record(0, question, done.copy(edits = edits), ""))
        val before = stage.disk.recordsWritten
        val shown = ChatEdits.Ready().transition(book.take(0, store.opened().seen, edits))
        assertEquals(before, stage.disk.recordsWritten)
        val writing = shown.transition(Apply(shown.banners.single())) as ChatEdits.Writing
        assertEquals(SaveResult.Saved, book.apply(0, writing))
        assertEquals(before + 1, stage.disk.recordsWritten)

        val reopened = stage.store()
        reopened.opened()
        val scope = CoroutineScope(coroutineContext + SupervisorJob())
        try {
            val model = ChatModel(scope, reopened.eraser, StoredChats(reopened)) { _, _ -> error("unexpected question") }
            model.open(question.conversation.toString())
            val read = withTimeout(10_000) { model.state.first { it.messages.isNotEmpty() } }
            assertTrue(read.edits.banners.isEmpty())
            assertEquals(before + 1, stage.disk.recordsWritten)
        } finally {
            scope.cancel()
        }
    }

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

    @Test fun pendingChatRetriesLeaveTheNewConnectionAloneUS83AC22() = runBlocking {
        val file = RecordFile(stage.folder)
        val mark = File(stage.folder, "health-connected")
        val access = LiveAccess(mark, FakeLiveReader(Readings(emptyMap()), emptySet()))
        val follow = FollowErase(file, EngineClient(StoreStage.engine, "phone"), Eraser { error("unused") }) { access.erase() }
        assertTrue(file.look(EraseLook.Shown(EraseWatch.Counted(0, "before"))))
        val next = EraseWatch.Counted(1, "after")
        val blocked = File(stage.folder, "chat-erase")
        assertTrue(blocked.mkdir())
        assertTrue(access.connect { true })
        assertEquals(Cleanup.ChatPending, follow.shown(StoreStage.sample, next))
        assertFalse(access.connected())
        assertTrue(access.connect { true })
        assertEquals(Cleanup.ChatPending, follow.shown(StoreStage.sample, next))
        assertTrue(blocked.delete())
        // Another phone erased at the same count a moment later.
        val later = EraseWatch.Counted(1, "later")
        assertEquals(Cleanup.Unconfirmed, follow.shown(StoreStage.sample, EraseWatch.Counted(0, "before")))
        assertEquals(Cleanup.Done, follow.shown(StoreStage.sample, later))
        assertEquals(later, file.counted())
        assertTrue(access.connected())
        assertEquals(1L, access.revision)
    }
}
