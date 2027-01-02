package com.drstanfield.healthroadmap.record

import androidx.compose.runtime.*
import com.drstanfield.healthroadmap.bridge.InboxAnswer
import com.drstanfield.healthroadmap.bridge.InboxView
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.engine.*
import com.drstanfield.healthroadmap.upload.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*

internal sealed interface InboxQuestion {
    data object Free : InboxQuestion
    data object Claimed : InboxQuestion
    class Answering(val after: InboxQuestion) : InboxQuestion
}

internal sealed interface InboxQuestionEvent {
    data object Claim : InboxQuestionEvent
    class Answer(val agree: Boolean) : InboxQuestionEvent
    data object Done : InboxQuestionEvent
}

internal fun transition(state: InboxQuestion, event: InboxQuestionEvent): InboxQuestion = when (event) {
    InboxQuestionEvent.Claim -> if (state == InboxQuestion.Free) InboxQuestion.Claimed else state
    is InboxQuestionEvent.Answer -> InboxQuestion.Answering(when {
        event.agree -> InboxQuestion.Free
        state is InboxQuestion.Answering -> state.after
        else -> state
    })
    InboxQuestionEvent.Done -> (state as? InboxQuestion.Answering)?.after ?: state
}

internal sealed interface ReviewPresentation {
    data object Prepared : ReviewPresentation
    data object Shown : ReviewPresentation
    data object Closed : ReviewPresentation
}

internal fun transition(state: ReviewPresentation, quiet: Boolean) = when {
    state != ReviewPresentation.Prepared -> state
    quiet -> ReviewPresentation.Shown
    else -> ReviewPresentation.Closed
}

internal class Inbox(
    private val store: RecordStore, private val scope: CoroutineScope,
    private val cloud: CloudConnection, private val file: InboxFile,
) {
    class Review(val door: Door.Review, val decline: String) {
        var presentation by mutableStateOf<ReviewPresentation>(ReviewPresentation.Prepared)
            private set

        fun present(quiet: Boolean) { presentation = transition(presentation, quiet) }
    }
    enum class Ending { closed, declined }

    var view by mutableStateOf<InboxView?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var review by mutableStateOf<Review?>(null)
        private set
    @Volatile private var shownAt = 0L
    var question by mutableStateOf<InboxQuestion>(InboxQuestion.Free)
        private set
    private val commands = Mutex()
    private val stopping = Mutex()
    @Volatile private var ending: String? = null
    private val settling = Mutex()
    private val uploads = Mutex()
    val occupied get() = commands.isLocked || stopping.isLocked || uploads.isLocked || busy || review != null || settling.isLocked
    /** An answer still to be saved is not [occupied]: the next automatic check saves it. */
    val atRest get() = !occupied && ending == null

    init {
        cloud.publishInbox = ::show
        cloud.checkInbox = { run("auto") }
        scope.launch {
            store.eraser.generation.collect { if (it != 0L) interrupt() }
        }
    }

    // Pushes, forgets and returned views all arrive on the engine queue.
    @Synchronized private fun show(answer: InboxAnswer?) {
        if (answer == null || store.open?.session == null) return reset()
        view = answer.view
        busy = answer.busy
    }

    @Synchronized fun reset() {
        shownAt++
        view = null
        busy = false
        ending = null
        review?.door?.runner?.close()
        review = null
    }

    @Synchronized fun interrupt() {
        shownAt++
        review?.let { end(it, Ending.closed) }
    }

    @Synchronized fun claimQuestion(): Boolean {
        val before = question
        question = transition(before, InboxQuestionEvent.Claim)
        return before != question
    }

    @Synchronized fun claim(owner: Any) = !stopping.isLocked && review == null && uploads.tryLock(owner)
    fun release(owner: Any) = uploads.unlock(owner)

    suspend fun <T> save(write: suspend () -> T) = stopping.withLock { write() }

    @Synchronized fun run(kind: String): Job {
        if (kind == "auto" && occupied) return Job().apply { complete() }
        val before = question
        if (kind == "enable" || kind == "off") question = transition(before, InboxQuestionEvent.Answer(kind == "enable"))
        val pending = question
        val job = if (kind == "off") off { true } else queue(kind, shownAt)
        if (pending !== before) job.invokeOnCompletion {
            synchronized(this) {
                if (question === pending) question = transition(pending, InboxQuestionEvent.Done)
            }
        }
        return job
    }

    // Take a place before dispatching, even when the caller is on the main thread.
    private fun queue(kind: String, order: Long) = scope.launch(start = CoroutineStart.UNDISPATCHED) {
        commands.withLock {
            yield()
            if (stopping.isLocked) stopping.withLock { }
            if (order == shownAt) runCatching { send(kind, order) }
        }
    }

    @Synchronized fun off(prepare: suspend () -> Boolean): Job {
        val order = ++shownAt
        cloud.inbox?.send(InboxEvent.End)
        return scope.launch(start = CoroutineStart.UNDISPATCHED) {
            stopping.withLock {
                yield()
                runCatching { if (prepare()) send("off", order) }
            }
        }
    }

    private suspend fun send(kind: String, order: Long) {
        val start = cloud.countedScope() ?: return
        if (order != shownAt || (kind != "off" && !settle())) return
        if (start != cloud.countedScope() || order != shownAt) return
        if (kind == "off") return stop(start, order)
        if (file.owesOff()) {
            stopping.withLock {
                if (order != shownAt) return
                if (kind == "enable") file.clearOff() else stop(start, order)
                if (file.owesOff()) return
            }
        }
        val seen = store.open?.seen ?: return
        if (start != cloud.countedScope() || order != shownAt) return
        val delivery = ask(kind, order) ?: return
        val prepared = delivery.answer.review ?: return
        val now = cloud.inboxScope()
        val closing: Job = synchronized(this) {
            if (start.session != store.open?.session) return
            if (uploads.isLocked || order != shownAt || !start.matches(now, seen) ||
                store.uploadRecord(seen, start.generation)?.session != start.session) {
                return@synchronized end(prepared.state, Ending.closed)
            }
            val files = Originals(delivery.originals)
            val runner = UploadRunner(scope, store, seen, files, null, start.generation) { _, _, _ -> error("Already read") }
            runner.adopt(prepared.state)
            review = Review(Door.Review(runner), prepared.decline)
            return
        }
        closing.join()
    }

    private suspend fun stop(start: InboxScope, order: Long) {
        val view = ask("off", order)?.answer?.view ?: return
        if (!view.settings.checked && view.message == null && start == cloud.countedScope() && file.owesOff()) file.clearOff()
    }

    private suspend fun ask(kind: String, order: Long) =
        store.uploads.inboxRun(buildJsonObject { put("kind", kind) }.toString(), kind == "off") { order == shownAt }

    @Synchronized fun finish(ended: Review, how: Ending) {
        if (ended !== review) return
        if (ended.door.busy(ended.door.runner.state.value)) return
        end(ended, how)
    }

    private fun end(ended: Review, how: Ending) {
        val runner = ended.door.runner
        val state = (runner.state.value as? Upload.Running)?.state.orEmpty()
        review = null
        runner.close()
        end(state, how)
    }

    private fun end(state: String, how: Ending): Job {
        ending = buildJsonObject {
            put("kind", "reviewed")
            put("state", state)
            put("answer", how.name)
        }.toString()
        return scope.launch(start = CoroutineStart.UNDISPATCHED) { if (!settle()) settle() }
    }

    private suspend fun settle() = settling.withLock {
        val sent = ending ?: return@withLock true
        if (runCatching { store.uploads.inboxRun(sent) { ending === sent } }.getOrNull() == null) return@withLock false
        synchronized(this) { if (ending === sent) ending = null }
        true
    }
}

internal fun InboxScope.matches(now: InboxScope?, seen: Seen) =
    this == now && session == seen.session && erase == seen.erase

private class Originals(held: Map<String, UploadFile>) : UploadFiles {
    override val picks = held.toMutableMap()
    override fun originals() = picks.toMap()
    override fun forget(id: String) { picks.remove(id) }
    override fun close() = picks.clear()
    override fun file(id: String) = picks.getValue(id)
    override suspend fun list(id: String): Nothing = error("Already listed")
    override suspend fun convert(id: String): Nothing = error("Already read")
    override fun pages(id: String): Nothing = error("Already read")
    override fun dropPages(id: String) = Unit
}
