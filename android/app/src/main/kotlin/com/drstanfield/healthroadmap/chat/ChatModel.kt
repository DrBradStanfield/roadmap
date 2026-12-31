package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatConversation
import com.drstanfield.healthroadmap.bridge.ChatEditsPreview
import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.record.Eraser
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.changedErase
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.replacements
import java.time.LocalDate
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray

internal sealed class HistoryList : Unprinted() {
    object Unavailable : HistoryList()
    class Loaded(rows: List<ChatConversation>, val deleting: Set<String> = emptySet()) : HistoryList() {
        val all = rows
        val rows = rows.filterNot { it.id in deleting }
    }

    sealed interface Event {
        class Read(val rows: List<ChatConversation>?) : Event
        class Delete(val id: String) : Event
        class Deleted(val id: String) : Event
        class Refused(val id: String) : Event
        object Interrupted : Event
    }

    fun transition(event: Event): HistoryList = when (this) {
        Unavailable -> if (event is Event.Read && event.rows != null) Loaded(event.rows) else this
        is Loaded -> when (event) {
            is Event.Read -> event.rows?.let { Loaded(it, deleting) } ?: Unavailable
            is Event.Delete -> Loaded(all, deleting + event.id)
            is Event.Deleted -> Loaded(all.filterNot { it.id == event.id }, deleting - event.id)
            is Event.Refused -> Loaded(all, deleting - event.id)
            Event.Interrupted -> Loaded(all)
        }
    }
}

internal data class Exchange(
    val question: String,
    val answer: String = "",
    val sources: List<String> = emptyList(),
) : Unprinted()

internal sealed class Tail : Unprinted() {
    object Empty : Tail()
    class Pending(val pair: Exchange, val status: ChatReply = ChatReply.Thinking) : Tail()
    class Failed(val pair: Exchange, val reason: ChatReply) : Tail()

    fun transition(event: ChatReply): Tail {
        if (this !is Pending) return this
        return when (event) {
            is ChatReply.Status -> Pending(pair.copy(answer = ""), event)
            is ChatReply.Text -> Pending(pair.copy(answer = pair.answer + event.text), event)
            is ChatReply.Sources -> Pending(pair.copy(sources = event.titles), status)
            is ChatReply.Failed, ChatReply.CutOff -> Failed(pair, event)
            is ChatReply.Done -> Empty
            ChatReply.Thinking -> this
        }
    }
}

internal data class ChatState(
    val generation: Long,
    val id: UUID,
    val place: ChatPlace = ChatPlace.Health,
    val draft: ChatLimits.Edit = ChatLimits.edit(""),
    val turn: ChatTurn = ChatTurn(),
    val thread: ChatThreadRead = ChatThreadRead.Ready(),
    val follow: ChatFollow = ChatFollow.Following,
    val messages: List<ChatMessage> = emptyList(),
    val sources: Map<String, List<String>> = emptyMap(),
    val unsaved: Set<String> = emptySet(),
    val edits: ChatEdits = ChatEdits.Ready(),
    val tail: Tail = Tail.Empty,
    val history: HistoryList = HistoryList.Loaded(emptyList()),
    val undeleted: Set<String> = emptySet(),
) : Unprinted() {
    val busy get() = turn.busy || edits is ChatEdits.Writing
    val canAsk get() = !busy && thread.canAsk
    fun latest() = follow.transition(ChatFollow.Event.ToLatest)

    fun leave(next: UUID) = copy(id = next, messages = emptyList(), sources = emptyMap(), unsaved = emptySet(),
        tail = Tail.Empty, edits = edits.transition(DropEdits), follow = latest(), thread = thread.transition(ChatThreadRead.Event.Leave))

    fun start(question: Question, next: ChatLimits.Edit) = copy(turn = turn.transition(ChatTurn.Event.Send),
        draft = next, follow = latest(), tail = Tail.Pending(Exchange(question.message)))

    fun settled(number: Long, saved: Boolean) = copy(turn = turn.transition(ChatTurn.Event.Done(number)),
        unsaved = if (saved) unsaved else unsaved + messages.last().id)

    fun stop(): ChatState {
        if (!turn.canStop) return this
        val restore = (tail as? Tail.Pending)?.pair?.question.orEmpty()
        return copy(turn = turn.transition(ChatTurn.Event.Stop), tail = Tail.Empty,
            draft = if (draft.text.isEmpty()) ChatLimits.edit(restore) else draft)
    }

    fun interrupted(at: Long): ChatState {
        val stopped = if (turn.phase == ChatTurn.Phase.Answered) settled(turn.turn, false) else stop()
        return stopped.copy(generation = at, edits = edits.transition(DropEdits), history = history.transition(HistoryList.Event.Interrupted),
            thread = if (thread is ChatThreadRead.Loading) thread.transition(ChatThreadRead.Event.Leave) else thread)
    }

    fun erased(at: Long, next: UUID) = ChatState(at, next, edits = edits.transition(DropEdits), turn = turn.transition(ChatTurn.Event.Erase).transition(ChatTurn.Event.Stop),
        thread = thread.transition(ChatThreadRead.Event.Leave))

    fun reply(number: Long, event: ChatReply): ChatState {
        if (!turn.shows(number) || tail !is Tail.Pending) return this
        val next = tail.transition(event)
        if (event is ChatReply.Done) {
            val pair = tail.pair
            val user = ChatMessage("q$number", "user", pair.question, "")
            val answer = ChatMessage("a$number", "assistant", event.content ?: pair.answer, "", event.isFallback)
            return copy(turn = turn.transition(ChatTurn.Event.Answered(number)), tail = next,
                messages = messages + user + answer, sources = sources + (answer.id to pair.sources))
        }
        val step = if (next is Tail.Failed) ChatTurn.Event.Failed(number) else ChatTurn.Event.Delta(number)
        return copy(turn = turn.transition(step), tail = next)
    }
}

internal interface ChatBook {
    val seen: Seen?
    suspend fun take(at: Long, asked: Seen, edits: JsonArray): EditEvent
    suspend fun apply(at: Long, writing: ChatEdits.Writing): SaveResult
    suspend fun list(at: Long): List<ChatConversation>?
    suspend fun messages(at: Long, id: String): List<ChatMessage>?
    suspend fun delete(at: Long, id: String): Boolean
    suspend fun record(at: Long, question: Question, done: ChatReply.Done, streamed: String): Boolean
}

internal class StoredChats(private val store: RecordStore) : ChatBook {
    override val seen get() = store.open?.seen
    override suspend fun apply(at: Long, writing: ChatEdits.Writing) = store.chatEdit(at, writing.banner.seen, writing.edit)

    override suspend fun take(at: Long, asked: Seen, edits: JsonArray): EditEvent {
        val edit = EngineEdit.ChatEdits("medications", edits, LocalDate.now().toString())
        var preview: ChatEditsPreview? = null
        val result = store.chatEdit(at, asked, edit) { preview = it }
        return preview?.let { Taken(asked, edit, it, result) }
            ?: Unreadable(asked, if (result is SaveResult.Refused) "moved" else "unreadable")
    }

    override suspend fun list(at: Long): List<ChatConversation>? = store.history(at) { this.list(at) }
    override suspend fun messages(at: Long, id: String): List<ChatMessage>? = store.history(at) { this.messages(at, id) }
    override suspend fun delete(at: Long, id: String) = store.history(at) { this.delete(at, id) } == true
    override suspend fun record(at: Long, question: Question, done: ChatReply.Done, streamed: String) =
        store.history(at) { this.record(at, question, done, streamed) } == true
}

/** Called on the main thread, with the window's main scope. */
internal class ChatModel(
    private val scope: CoroutineScope,
    private val eraser: Eraser,
    private val book: ChatBook,
    private val ask: suspend (Question, (ChatReply) -> Unit) -> ChatReply,
) {
    constructor(scope: CoroutineScope, store: RecordStore, line: ChatLine) : this(scope, store.eraser, StoredChats(store),
        { question, show -> store.open?.let { line.ask(question, it.text, show) } ?: ChatReply.Failed(null, false) }) {
        scope.launch { store.changedErase.collect { clear(eraser.generation.value) } }
    }

    private val held = MutableStateFlow(ChatState(eraser.generation.value, UUID.randomUUID()))
    val state = held.asStateFlow()
    private var request: Job = Job().apply { complete() }
    private var refresh = 0L

    init {
        scope.launch { eraser.replacements.collect { clear(eraser.generation.value) } }
        scope.launch {
            eraser.generation.collect { at ->
                if (held.value.generation != at) {
                    request.cancel()
                    refresh++
                    held.value = held.value.interrupted(at)
                }
            }
        }
    }

    private fun clear(at: Long) {
        request.cancel()
        refresh++
        held.value = held.value.erased(at, UUID.randomUUID())
    }

    private fun live(at: Long) = held.value.generation == at && eraser.accepts(at)

    fun go(tap: ChatPlace.Tap) {
        held.value = held.value.run { copy(place = place.transition(tap)) }
    }

    fun type(text: String) { if (live(held.value.generation)) held.value = held.value.copy(draft = ChatLimits.edit(text)) }
    fun follow(event: ChatFollow.Event) { held.value = held.value.run { copy(follow = follow.transition(event)) } }

    fun stop() {
        if (!held.value.turn.canStop) return
        request.cancel()
        held.value = held.value.stop()
    }

    fun starter(text: String) = send(text, held.value.draft)

    fun send() = send(held.value.draft.text, ChatLimits.edit(""))

    fun retry() {
        val now = held.value
        (now.thread as? ChatThreadRead.Failed)?.let { open(it.id) }
        if (now.thread.canAsk) (now.tail as? Tail.Failed)?.let { send(it.pair.question, now.draft) }
    }

    private fun send(text: String, draft: ChatLimits.Edit) {
        val now = held.value
        val at = now.generation
        if (!live(at) || !now.canAsk || text.isBlank()) return
        val asked = book.seen
        val question = Question(text.trim(), now.id, now.messages)
        held.value = now.start(question, draft)
        val number = held.value.turn.turn
        request = scope.launch {
            if (!live(at)) return@launch
            val result = coroutineScope {
                ask(question) { event ->
                    launch { if (live(at)) held.value = held.value.reply(number, event) }
                }
            }
            if (!live(at) || !held.value.turn.shows(number)) return@launch
            val answered = held.value.reply(number, result)
            held.value = answered
            if (result !is ChatReply.Done) return@launch
            val last = answered.messages.last()
            val saved = book.record(at, question, result, last.content)
            if (result.edits != null && asked != null && live(at) && held.value.turn.shows(number)) {
                val taken = book.take(at, asked, result.edits)
                if (live(at) && held.value.turn.shows(number)) change(taken)
            }
            if (live(at) && held.value.turn.shows(number)) {
                held.value = held.value.settled(number, saved)
                if (saved) history()
            }
        }
    }

    private fun change(event: EditEvent) {
        held.value = held.value.run { copy(edits = edits.transition(event)) }
    }

    fun edit(event: EditEvent) {
        val now = held.value
        if (now.busy || !live(now.generation)) return
        change(event)
        val writing = held.value.edits as? ChatEdits.Writing ?: return
        scope.launch {
            val result = book.apply(now.generation, writing)
            if (live(now.generation)) change(Finished(writing, result))
        }
    }

    fun newChat() {
        if (live(held.value.generation) && !held.value.busy) held.value = held.value.leave(UUID.randomUUID())
    }

    fun open(id: String) {
        val now = held.value
        val at = now.generation
        if (!live(at) || now.busy) return
        val read = now.thread.transition(ChatThreadRead.Event.Open(id))
        held.value = now.copy(thread = read)
        scope.launch {
            val messages = book.messages(at, id)
            if (!live(at) || held.value.thread != read) return@launch
            val key = runCatching { UUID.fromString(id) }.getOrNull()
            val event = if (messages.isNullOrEmpty() || key == null) ChatThreadRead.Event.Unreadable(read.attempt)
                else ChatThreadRead.Event.Loaded(read.attempt)
            held.value = held.value.leave(key ?: now.id).copy(thread = read.transition(event), messages = if (key == null) emptyList() else messages.orEmpty())
        }
    }

    fun history() {
        val at = held.value.generation
        if (!live(at)) return
        val mine = ++refresh
        scope.launch {
            val rows = book.list(at)
            if (live(at) && refresh == mine) held.value = held.value.run { copy(history = history.transition(HistoryList.Event.Read(rows))) }
        }
    }

    fun delete(id: String) {
        val now = held.value
        if (!live(now.generation) || now.busy) return
        if (id in (now.history as? HistoryList.Loaded)?.deleting.orEmpty()) return
        if (now.id.toString() == id || (now.thread as? ChatThreadRead.Loading)?.id == id) newChat()
        refresh++
        held.value = held.value.run { copy(history = history.transition(HistoryList.Event.Delete(id)), undeleted = undeleted - id) }
        scope.launch {
            val deleted = book.delete(now.generation, id)
            if (!live(now.generation)) return@launch
            val event = if (deleted) HistoryList.Event.Deleted(id) else HistoryList.Event.Refused(id)
            held.value = held.value.run {
                copy(history = history.transition(event), undeleted = if (deleted) undeleted else undeleted + id)
            }
            history()
        }
    }
}
