package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatConversation
import com.drstanfield.healthroadmap.bridge.ChatEditReview
import com.drstanfield.healthroadmap.bridge.ChatEditsPreview
import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.record.*
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonArray
import org.junit.Assert.*
import org.junit.Test

/** US-84 */
class ChatModelTest {
    private val id = UUID.randomUUID().toString()
    private val row = ChatConversation(id, "title", "", "")
    private val message = ChatMessage("q", "user", "earlier", "")
    private val done = ChatReply.Done("final", false, null)
    private val outcome = CompletableDeferred<EraseEvent>()
    private val eraser = Eraser { outcome.await() }
    private var rows = listOf(row)
    private var confirm = false
    private val asked = mutableListOf<Question>()
    private val saved = mutableListOf<String>()
    private var waitAt = ""
    private val go = CompletableDeferred<Unit>()
    private var reply: ChatReply = done
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

    private suspend fun pause(step: String) {
        if (waitAt == step) go.await()
    }

    private var proposals = 0
    private var writes = 0
    private val book = object : ChatBook {
        override val seen = Seen("", 0, "", "", emptyMap())

        override suspend fun take(at: Long, asked: Seen, edits: JsonArray): EditEvent {
            assertSame(seen, asked)
            proposals++
            pause("preview")
            return Taken(seen, EngineEdit.ChatEdits("medications", edits, ""),
                ChatEditsPreview(review = ChatEditReview(emptyList())), SaveResult.Saved)
        }

        override suspend fun apply(at: Long, writing: ChatEdits.Writing): SaveResult {
            writes++
            pause("apply")
            return SaveResult.Saved
        }

        override suspend fun list(at: Long): List<ChatConversation>? {
            pause("list")
            return rows
        }

        override suspend fun messages(at: Long, id: String): List<ChatMessage>? {
            pause("read")
            return if (id == row.id) listOf(message) else null
        }

        override suspend fun delete(at: Long, id: String): Boolean {
            pause("delete")
            return false
        }

        override suspend fun record(at: Long, question: Question, done: ChatReply.Done, streamed: String): Boolean {
            pause("write")
            if (eraser.accepts(at)) saved += streamed
            return confirm
        }
    }

    private val model = ChatModel(scope, eraser, book) { question, show ->
        asked += question
        pause("ask")
        show(ChatReply.Text("early"))
        show(ChatReply.Status("status"))
        show(ChatReply.Thinking)
        show(ChatReply.Text("partial"))
        show(ChatReply.Sources(listOf("source")))
        pause("stream")
        reply
    }
    private val state get() = model.state.value

    @org.junit.After fun close() {
        outcome.complete(EraseEvent.Ended(EraseOutcome.NotSaved))
        scope.cancel()
    }

    private val shown get() = (state.history as HistoryList.Loaded).rows

    @Test fun doubleTapAndOpeningHistoryNeverRepeatAnEdit() {
        reply = done.copy(edits = JsonArray(emptyList()))
        waitAt = "apply"
        model.starter("question")
        val tap = Apply(state.edits.banners.single())
        repeat(2) { model.edit(tap) }
        assertFalse(state.canAsk)
        go.complete(Unit)
        model.edit(tap)
        model.open(id)
        assertTrue(state.edits.banners.isEmpty())
        assertEquals(1, proposals)
        assertEquals(1, writes)
    }

    @Test fun answeredStaysLockedThroughPreview() {
        reply = done.copy(edits = JsonArray(emptyList()))
        waitAt = "preview"
        model.starter("question")
        model.stop()
        model.starter("second")
        assertEquals(ChatTurn.Phase.Answered, state.turn.phase)
        go.complete(Unit)
        assertTrue(state.canAsk)
        assertEquals(1, proposals)
        assertEquals(1, state.edits.banners.size)
        model.newChat()
        assertTrue(state.edits.banners.isEmpty())
    }

    @Test fun failedDeleteRestoresTheHiddenRow() {
        model.history()
        waitAt = "delete"
        model.delete(id)
        assertTrue(shown.isEmpty())
        model.history()
        assertTrue(shown.isEmpty())
        go.complete(Unit)
        assertEquals(listOf(row), shown)
        assertEquals(setOf(id), state.undeleted)
    }

    @Test fun refreshDuringTurnAndAfterSave() {
        waitAt = "stream"
        confirm = true
        model.type("question")
        model.send()
        model.history()
        assertEquals(listOf(row), shown)
        rows = listOf(row.copy(title = "updated"))
        go.complete(Unit)
        assertEquals(rows, shown)
        assertTrue(state.unsaved.isEmpty())
    }

    @Test fun refusalKeepsDraftAndTranscriptButStopsTheTurn() {
        model.open(id)
        waitAt = "stream"
        model.type("question")
        model.send()
        model.type("later")
        eraser.send(EraseEvent.Asked)
        assertEquals(Tail.Empty, state.tail)
        assertEquals("later", state.draft.text)
        assertEquals(listOf(message), state.messages)
        model.send()
        assertEquals(1, asked.size)
        eraser.send(EraseEvent.Ended(EraseOutcome.NotSaved))
        go.complete(Unit)
        assertEquals(id, state.id.toString())
        assertEquals("later", state.draft.text)
        assertEquals(listOf(message), state.messages)
        assertTrue(saved.isEmpty() && state.canAsk)
    }

    @Test fun onlyReplacementClearsThePage() {
        for (result in listOf(EraseOutcome.Deleted, EraseOutcome.NotConfirmed, EraseOutcome.BothPending, EraseOutcome.ChatPending, EraseOutcome.NotRead, EraseOutcome.NotSaved)) {
            model.open(id)
            model.type("later")
            eraser.send(EraseEvent.Asked)
            assertEquals(listOf(message), state.messages)
            eraser.send(EraseEvent.Ended(result))
            val kept = result in setOf(EraseOutcome.NotRead, EraseOutcome.NotSaved)
            assertEquals(if (kept) "later" else "", state.draft.text)
            assertEquals(if (kept) listOf(message) else emptyList(), state.messages)
            eraser.send(EraseEvent.Closed)
        }
    }

    @Test fun tailAndListTables() {
        val pending = Tail.Pending(Exchange("question"))
        val failed = Tail.Failed(pending.pair, ChatReply.CutOff)
        for (event in listOf(ChatReply.Text("a"), ChatReply.Status("s"), ChatReply.Thinking, ChatReply.Sources(emptyList()), done, ChatReply.CutOff, ChatReply.Failed(null, false))) {
            assertSame(Tail.Empty, Tail.Empty.transition(event))
            assertSame(failed, failed.transition(event))
            val result = pending.transition(event)
            when (event) {
                done -> assertSame(Tail.Empty, result)
                ChatReply.CutOff, is ChatReply.Failed -> assertTrue(result is Tail.Failed)
                else -> assertTrue(result is Tail.Pending)
            }
        }
        val rows = listOf(row)
        val read = HistoryList.Event.Read(rows)
        val hide = HistoryList.Event.Delete(id)
        val loaded = HistoryList.Loaded(rows)
        val hidden = loaded.transition(hide)
        val events = listOf(read, hide, HistoryList.Event.Deleted(id), HistoryList.Event.Refused(id), HistoryList.Event.Interrupted)
        val table = mapOf(
            HistoryList.Unavailable to listOf(rows, null, null, null, null),
            loaded to listOf(rows, emptyList(), emptyList(), rows, rows),
            hidden to listOf(emptyList(), emptyList(), emptyList(), rows, rows),
        )
        for ((history, expected) in table) {
            assertSame(HistoryList.Unavailable, history.transition(HistoryList.Event.Read(null)))
            for ((event, visible) in events.zip(expected)) {
                assertEquals(visible, (history.transition(event) as? HistoryList.Loaded)?.rows)
            }
        }
    }

    @Test fun retryUsesOnlyFinishedMessagesAndSettlesOnce() {
        model.open(id)
        model.type("  question  ")
        reply = ChatReply.CutOff
        model.send()
        assertEquals("partial", (state.tail as Tail.Failed).pair.answer)
        assertTrue(saved.isEmpty())
        model.type("later")
        reply = done
        model.retry()
        assertEquals(listOf("final"), saved)
        assertEquals(listOf("earlier", "question", "final"), state.messages.map { it.content })
        assertEquals(listOf("source"), state.sources[state.messages.last().id])
        assertEquals(setOf(state.messages.last().id), state.unsaved)
        assertEquals("later", state.draft.text)
        assertEquals(listOf(listOf(message), listOf(message)), asked.map { it.finished })
    }

    @Test fun stopRestoresOnlyAnEmptyBox() {
        waitAt = "stream"
        model.type("one")
        model.send()
        model.stop()
        assertEquals("one", state.draft.text)
        model.send()
        model.type("two")
        model.stop()
        go.complete(Unit)
        assertEquals("two", state.draft.text)
        assertTrue(state.messages.isEmpty() && saved.isEmpty())
    }

    @Test fun failedAndStaleReadsCannotSupplyContext() {
        model.type("draft")
        model.open(UUID.randomUUID().toString())
        model.send()
        assertTrue(state.thread is ChatThreadRead.Failed)
        waitAt = "read"
        model.open(id)
        model.send()
        assertTrue(asked.isEmpty())
        model.newChat()
        go.complete(Unit)
        assertTrue(state.canAsk && state.messages.isEmpty())
        model.open(id)
        model.delete(id)
        assertNotEquals(id, state.id.toString())
        assertEquals(setOf(id), state.undeleted)
    }

    @Test fun answeredLocksStopAndSend() {
        waitAt = "write"
        model.type("first")
        model.send()
        model.stop()
        model.type("later")
        model.send()
        assertEquals(ChatTurn.Phase.Answered, state.turn.phase)
        go.complete(Unit)
        assertEquals(1, asked.size)
        assertTrue(state.canAsk)
    }

    @Test fun eraseAtEachWait() {
        for (step in listOf("list", "read", "delete", "ask", "stream", "write")) {
            val test = ChatModelTest()
            try {
                test.eraseWhileWaiting(step)
            } finally {
                test.close()
            }
        }
    }

    private fun eraseWhileWaiting(step: String) {
        waitAt = step
        model.type("question")
        when (step) {
            "list" -> model.history()
            "read" -> model.open(id)
            "delete" -> model.delete(id)
            else -> model.send()
        }
        val before = state.id
        eraser.send(EraseEvent.Asked)
        go.complete(Unit)
        assertEquals(step, before, state.id)
        assertTrue(step, state.canAsk && saved.isEmpty())
        eraser.send(EraseEvent.Ended(EraseOutcome.Deleted))
        assertNotEquals(step, before, state.id)
        assertTrue(step, state.messages.isEmpty() && state.draft.text.isEmpty() && state.undeleted.isEmpty())
        assertTrue(step, state.tail == Tail.Empty && state.canAsk && saved.isEmpty())
        assertTrue(step, (state.history as HistoryList.Loaded).rows.isEmpty())
    }
}
