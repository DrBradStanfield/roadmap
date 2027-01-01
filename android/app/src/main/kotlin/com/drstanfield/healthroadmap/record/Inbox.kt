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

internal class Inbox(
    private val store: RecordStore, private val scope: CoroutineScope,
    private val cloud: CloudConnection, private val file: InboxFile,
) {
    class Review(val door: Door.Review, val decline: String)
    enum class Ending { closed, declined }

    var view by mutableStateOf<InboxView?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var review by mutableStateOf<Review?>(null)
        private set
    @Volatile private var shownAt = 0L
    private var asked = false
    @Volatile private var ending: String? = null
    private val settling = Mutex()
    private val uploads = Mutex()
    val occupied get() = uploads.isLocked || busy || review != null || settling.isLocked

    init {
        cloud.publishInbox = ::show
        cloud.checkInbox = { run("auto") }
        scope.launch {
            store.eraser.generation.collect { if (it != 0L) reset() }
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

    @Synchronized fun claimQuestion(): Boolean {
        if (asked) return false
        asked = true
        return true
    }

    @Synchronized fun claim(owner: Any): Boolean = !busy && review == null && uploads.tryLock(owner)
    fun release(owner: Any) = uploads.unlock(owner)

    fun run(kind: String): Job {
        if (kind == "off") stopSharing()
        val order = shownAt
        val owner = Any()
        val admitted = kind == "off" || claim(owner)
        return scope.launch {
            if (!admitted) return@launch
            try {
                runCatching { send(kind, order) }
            } finally {
                if (kind != "off") release(owner)
            }
        }
    }

    private suspend fun send(kind: String, order: Long) {
        val start = cloud.countedScope() ?: return
        if (!settle() || start != cloud.countedScope() || order != shownAt) return
        if (kind == "enable" && file.owesOff()) file.clearOff()
        if (file.owesOff()) {
            val answer = ask("off")?.answer?.view ?: return
            if (answer.settings.checked || answer.message != null || start != cloud.countedScope()) return
            file.clearOff()
            if (kind == "off") return
        }
        val seen = store.open?.seen ?: return
        if (start != cloud.countedScope() || order != shownAt) return
        val delivery = ask(kind) ?: return
        val prepared = delivery.answer.review ?: return
        val now = cloud.inboxScope()
        synchronized(this) {
            if (order != shownAt || !start.matches(now, seen) || store.uploadRecord(seen, start.generation)?.session != start.session) return
            val files = Originals(delivery.originals)
            val runner = UploadRunner(scope, store, seen, files, null, start.generation) { _, _, _ -> error("Already read") }
            runner.adopt(prepared.state)
            review = Review(Door.Review(runner), prepared.decline)
        }
    }

    private suspend fun ask(kind: String) = store.uploads.inboxRun(buildJsonObject { put("kind", kind) }.toString())

    @Synchronized fun finish(ended: Review, how: Ending) {
        if (ended !== review) return
        val runner = ended.door.runner
        val current = runner.state.value
        if (ended.door.busy(current)) return
        ending = buildJsonObject {
            put("kind", "reviewed")
            put("state", (current as? Upload.Running)?.state.orEmpty())
            put("answer", how.name)
        }.toString()
        review = null
        runner.close()
        scope.launch(start = CoroutineStart.UNDISPATCHED) { if (!settle()) settle() }
    }

    private suspend fun settle() = settling.withLock {
        val sent = ending ?: return@withLock true
        if (runCatching { store.uploads.inboxRun(sent) }.getOrNull() == null) return@withLock false
        synchronized(this) { if (ending === sent) ending = null }
        true
    }

    fun stopSharing() {
        cloud.inbox?.send(InboxEvent.End)
        synchronized(this) { shownAt++ }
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
