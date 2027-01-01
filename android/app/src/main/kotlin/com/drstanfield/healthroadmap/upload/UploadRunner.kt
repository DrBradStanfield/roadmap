package com.drstanfield.healthroadmap.upload

import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.RefusalReason
import com.drstanfield.healthroadmap.bridge.UploadEffect
import com.drstanfield.healthroadmap.bridge.UploadFlags
import com.drstanfield.healthroadmap.bridge.UploadView
import com.drstanfield.healthroadmap.bridge.UploadViewSection
import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.engine.EngineClient.Companion.wire
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.record.*
import java.security.MessageDigest
import java.time.Instant
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*

internal interface UploadFiles : AutoCloseable {
    val picks: Map<String, UploadFile>
    fun originals(): Map<String, UploadFile>
    fun file(id: String): UploadFile
    suspend fun list(id: String): Map<String, UploadFile>
    suspend fun convert(id: String): Pages
    fun pages(id: String): UploadFile
    fun cutPages(id: String) = false
    fun dropPages(id: String)
    fun forget(id: String)

    class Pages(val count: Int, val truncated: Boolean)
}

internal sealed interface Upload {
    data object Starting : Upload
    class Running(val state: String, val view: UploadView, val bodies: Map<String, String> = emptyMap()) : Upload
    class Claimed(val shown: Running) : Upload
    data object NotConfirmed : Upload
    data object Closed : Upload
}

internal fun Upload?.keepsResult() = (this as? Upload.Running)?.view?.done != null || this == Upload.NotConfirmed

internal fun transition(current: Upload, next: Upload): Upload = when {
    current == Upload.Closed || current == Upload.NotConfirmed || next == Upload.Starting -> current
    next is Upload.Claimed && current !== next.shown -> current
    else -> next
}

private fun event(type: String, fields: JsonObjectBuilder.() -> Unit = {}) = buildJsonObject {
    put("type", type)
    fields()
}

private fun choice(id: String, change: JsonObject) = event("chose") {
    put("id", id)
    put("change", change)
    put("now", Instant.now().wire())
}

internal fun UploadView.saveEvent() = event("saveStarted") {
    put("reviewed", Json.encodeToJsonElement(reviewed.orEmpty()))
    fits?.let { put("reviewedFits", Json.encodeToJsonElement(it.filter { f -> f.ready }.map { f -> f.fileId })) }
    letters?.let { put("reviewedLetters", Json.encodeToJsonElement(it.filter { f -> f.ready }.map { f -> f.fileId })) }
}

private fun Map<String, UploadFile>.listed(picked: Boolean) = buildJsonArray {
    for ((id, file) in this@listed) addJsonObject {
        put("id", id)
        put("name", file.name)
        put("bytes", file.length)
        if (picked) {
            put("kind", if (file.type == "application/zip") "zip" else "file")
            if (file is HeldFile && !file.original) put("original", false)
        }
    }
}

internal class UploadRunner(
    parent: CoroutineScope, private val store: RecordStore, private val seen: Seen,
    private val files: UploadFiles, private val line: ChatLine,
    private val at: Long = store.eraser.generation.value,
    private val send: suspend (UploadFile, String, UploadFlags) -> JsonObject,
) {
    constructor(parent: CoroutineScope, store: RecordStore, seen: Seen, files: UploadFiles, line: ChatLine, cache: java.io.File, at: Long) :
        this(parent, store, seen, files, line, at, LabRead(line, cache)::send)

    private val engine = store.uploads
    private val record get() = checkNotNull(store.uploadRecord(seen, at))
    private val held = MutableStateFlow<Upload>(Upload.Starting)
    val state = held.asStateFlow()
    private val queue = Channel<suspend CoroutineScope.() -> Unit>(Channel.UNLIMITED)
    private val problems = mutableMapOf<String, String>()
    private val tasks = mutableMapOf<String, Job>()
    private val session: Job = parent.launch(Dispatchers.IO, start = CoroutineStart.UNDISPATCHED) {
        try {
            coroutineScope {
                launch {
                    merge(store.erasures, store.eraser.generation.filter { it != at && !keepsResult() }.map {}).first()
                    held.update { transition(it, Upload.Closed) }
                    this@coroutineScope.cancel()
                }
                launch {
                    store.state.map { store.uploadRecord(seen, at)?.let { it.text to it.session } }.distinctUntilChanged().collect { text ->
                        if (keepsResult()) return@collect
                        if (text == null) this@coroutineScope.cancel()
                        else enqueue { if (!keepsResult()) (held.value as? Upload.Running)?.let { draw(it.state, it) } }
                    }
                }
                for (turn in queue) turn(this)
            }
        } catch (_: Exception) {
            // A failed step loses its event. Never continue from the preceding state.
        } finally {
            held.update { transition(it, Upload.Closed) }
            queue.cancel()
            tasks.clear()
            files.close()
        }
    }

    fun keepsResult() = held.value.keepsResult()

    fun close() { session.cancel() }
    suspend fun withdraw(): Boolean {
        close()
        return store.withdrawUpload(line::withdrawLabs)
    }

    fun pick() = enqueue {
        if (held.value != Upload.Starting) return@enqueue
        val start = checkNotNull(engine.uploadStart())
        checkNotNull(engine.uploadVerdicts("{}"))
        checkNotNull(engine.uploadUsage(start))
        checkNotNull(engine.uploadSavePlan(start, record, Instant.now()))
        val probe = engine.uploadSave(start, record) as? EngineResult.Failure
        check((probe?.failure as? EngineFailure.Refused)?.reason == RefusalReason.NOT_SAVING)
        checkNotNull(engine.uploadStep(start, event("discard").toString(), record.text).valueOrNull())
        draw(start)
        step(event("picked") {
            put("needsConsent", !line.labsAgreed())
            put("files", files.picks.listed(true))
            put("now", Instant.now().wire())
        })
    }

    fun agree() = enqueue {
        if ((held.value as? Upload.Running)?.view?.phase != "consent") return@enqueue
        check(store.uploadConsent(seen, at) { ensureActive(); line.agreeLabs() })
        step(event("consented"))
    }

    fun stop() = enqueue { step(event("stop")) }
    fun retry(id: String) = enqueue { step(event("retry") { put("id", id) }) }
    fun discard() = enqueue { step(event("discard")) }
    fun choose(id: String, change: JsonObject) = enqueue { step(choice(id, change)) }

    fun save(shown: Upload.Running, titles: Map<String, String> = emptyMap()) {
        val claim = Upload.Claimed(shown)
        if (!shown.view.supported || !shown.view.save.enabled) return
        if (held.updateAndGet { transition(it, claim) } !== claim) return
        enqueue {
            if (held.value !== claim) return@enqueue
            // Publishing an intermediate page would release the claim before Save.
            var state = shown.state
            for (doc in shown.view.documents?.rows.orEmpty()) {
                val title = titles[doc.fileId] ?: continue
                if (title.isEmpty() || title == doc.title) continue
                val edit = choice(doc.fileId, documentChange("title", JsonPrimitive(title)))
                val next = advance(state, edit)
                check(next.effects.isEmpty())
                state = next.state
            }
            applyEvent(state, shown.view.saveEvent())
        }
    }

    private fun enqueue(turn: suspend CoroutineScope.() -> Unit) { queue.trySend(turn) }

    private fun UploadView.withProblems(): UploadView {
        val words = line.uploadConsent
        return copy(
            notices = notices.map {
                if (this@UploadRunner.files.cutPages(it.fileId) && it.line == words.getValue("truncated").jsonPrimitive.content)
                    it.copy(line = words.getValue("tooManyPages").jsonPrimitive.content) else it
            },
            files = files.copy(rows = files.rows.map { it.copy(status = problems[it.fileId] ?: it.status) }),
            sections = sections.map { section ->
                if (section !is UploadViewSection.Failed) section else section.copy(
                    rows = section.rows.map { it.copy(line = problems[it.fileId] ?: it.line) },
                )
            },
        )
    }

    private suspend fun draw(state: String, refreshing: Upload.Running? = null) {
        val snapshot = record
        val now = Instant.now()
        val view = checkNotNull(engine.uploadView(state, snapshot, now))
        val bodies = if (view.documents == null || view.done != null) emptyMap() else {
            checkNotNull(engine.uploadSavePlan(state, snapshot, now)).documents.associate { it.fileId to it.fields.contentMd }
        }
        checkNotNull(view.phase)
        checkNotNull(store.uploadRecord(seen, at))
        currentCoroutineContext().ensureActive()
        val next = Upload.Running(state, view.withProblems(), bodies)
        held.update { if (refreshing == null || refreshing === it) transition(it, next) else it }
    }

    private suspend fun CoroutineScope.step(event: JsonObject) {
        ensureActive()
        val current = when (val active = held.value) {
            is Upload.Claimed -> active.shown
            is Upload.Running -> active
            else -> return
        }
        applyEvent(current.state, event)
    }

    private suspend fun advance(state: String, event: JsonObject) =
        checkNotNull(engine.uploadStep(state, event.toString(), record.text).valueOrNull())

    private suspend fun CoroutineScope.applyEvent(state: String, event: JsonObject) {
        val next = advance(state, event)
        draw(next.state)
        ensureActive()
        if (event["type"] == JsonPrimitive("streamEnded")) {
            event.getValue("id").jsonPrimitive.content.takeIf { it in next.answered }?.let(files::dropPages)
        }
        for (effect in next.effects) carryOut(effect, next.state)
        if ((held.value as? Upload.Running)?.view?.phase == "choosing") close()
    }

    private fun CoroutineScope.carryOut(effect: UploadEffect, state: String) {
        when (effect) {
            is UploadEffect.Abort -> effect.ids.forEach { tasks.remove(it)?.cancel() }
            is UploadEffect.Forget -> effect.ids.forEach {
                tasks.remove(it)?.cancel()
                files.forget(it)
            }
            is UploadEffect.List -> work(effect.id, effect.run, "zipFailed") {
                val members = files.list(effect.id)
                event("listed") { put("members", members.listed(false)) }
            }
            is UploadEffect.Hash -> work(effect.id, effect.run, "hashFailed") {
                val hash = files.file(effect.id).hash()
                event("hashed") { put("hash", hash) }
            }
            is UploadEffect.Convert -> work(effect.id, effect.run, "convertFailed") {
                val pages = files.convert(effect.id)
                event("converted") { put("pages", pages.count); put("truncated", pages.truncated) }
            }
            is UploadEffect.Send -> work(effect.id, effect.run, "sendFailed") {
                send(files.pages(effect.id), seen.units, effect.flags)
            }
            is UploadEffect.Save -> launch {
                val (result, outcome) = store.saveUpload(seen, state, at, files.originals())
                if (result == SaveResult.NotConfirmed) {
                    held.update { transition(it, Upload.NotConfirmed) }
                    close()
                    return@launch
                }
                val answer = event(if (result == SaveResult.Saved) "saved" else "saveFailed") {
                    put("run", effect.run)
                    put("attempt", effect.attempt)
                    if (result == SaveResult.Saved) put("outcome", Json.encodeToJsonElement(checkNotNull(outcome)))
                    else put("message", result.problem)
                }
                enqueue { step(answer) }
            }
            is UploadEffect.Unknown -> error("Unknown upload effect")
        }
    }

    private fun CoroutineScope.work(id: String, run: Long, failure: String, make: suspend () -> JsonObject) {
        tasks[id] = launch {
            val token = coroutineContext.job
            val (answer, problem) = try {
                check(store.uploadRecord(seen, at) != null && line.labsAgreed())
                make() to null
            } catch (error: Exception) {
                ensureActive()
                val key = (error as? ReadFailure)?.reason
                val failed = when (failure) {
                    "sendFailed" -> labFailure("dropped")
                    "convertFailed" -> event(failure) { put("reason", "unreadable") }
                    else -> event(failure)
                }
                failed to key?.let { line.uploadConsent[it]?.jsonPrimitive?.content }
            }
            enqueue {
                if (!tasks.remove(id, token)) return@enqueue
                problems.remove(id)
                problem?.let { problems[id] = it }
                step(buildJsonObject {
                    answer.forEach { (k, v) -> put(k, v) }
                    put("run", run)
                    put(if (failure == "zipFailed") "zip" else "id", id)
                })
            }
        }
    }
}

private suspend fun UploadFile.hash(): String {
    val digest = MessageDigest.getInstance("SHA-256")
    stream { buffer, n -> digest.update(buffer, 0, n) }
    return "sha256-" + digest.digest().toHexString()
}
