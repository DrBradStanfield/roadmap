package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatConversation
import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.record.*
import java.util.UUID
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Test

/** US-84 */
class ChatModelTest {
    private val id = UUID.randomUUID().toString()
    private val row = ChatConversation(id, "title", "", "")
    private val message = ChatMessage("q", "user", "earlier", "")
    private val done = ChatReply.Done("final", false, null)
    private val eraser = Eraser { EraseEvent.Ended(EraseOutcome.NotSaved) }
    private val asked = mutableListOf<Question>()
    private val saved = mutableListOf<String>()
    private var waitAt = ""
    private val go = CompletableDeferred<Unit>()
    private var reply: ChatReply = done
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

    private suspend fun pause(step: String) {
        if (waitAt == step) go.await()
    }

    private val book = object : ChatBook {
        override suspend fun list(at: Long): List<ChatConversation>? {
            pause("list")
            return listOf(row)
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
            return false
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

    @org.junit.After fun close() = scope.cancel()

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
        for (history in listOf(HistoryList.Unavailable, HistoryList.Loaded(listOf(row)))) {
            assertSame(HistoryList.Unavailable, history.transition(null))
            assertEquals(emptyList<ChatConversation>(), (history.transition(emptyList()) as HistoryList.Loaded).rows)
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
        assertNotEquals(step, before, state.id)
        assertTrue(step, state.messages.isEmpty() && state.draft.text.isEmpty() && state.undeleted.isEmpty())
        assertTrue(step, state.tail == Tail.Empty && state.canAsk && saved.isEmpty())
        assertTrue(step, (state.history as HistoryList.Loaded).rows.isEmpty())
    }
}
