package com.drstanfield.healthroadmap.upload

import android.app.Application
import androidx.compose.runtime.*
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.chat.ChatLine
import com.drstanfield.healthroadmap.record.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*

internal sealed interface Door {
    data object Outside : Door
    class Withdrawing : Door
    data object StillSharing : Door
    class Busy : Door
    data object Question : Door
    data object Consent : Door
    data object Sources : Door
    class Picking(val cache: UploadCache, val shot: Capture?) : Door
    class Review(val runner: UploadRunner) : Door { val controls = ReviewControls() }
    data object Changed : Door
    data object Failed : Door
}

internal fun transition(from: Door, next: Door, upload: Upload? = null): Door = when (next) {
    Door.Outside -> next
    Door.Question -> if (from == Door.Outside) next else from
    is Door.Withdrawing -> if (from == Door.Outside || from == Door.Question || from is Door.Withdrawing) from else next
    Door.Changed -> when (from) {
        is Door.Review -> if (upload.keepsResult()) from else next
        is Door.Busy, Door.Consent, Door.Sources, is Door.Picking -> next
        else -> from
    }
    Door.StillSharing -> if (from is Door.Withdrawing) next else from
    is Door.Busy -> when (from) {
        Door.Outside, Door.Consent, Door.Sources, is Door.Picking -> next
        else -> from
    }
    Door.Failed -> if (from is Door.Busy || from is Door.Picking) next else from
    else -> if (from is Door.Busy) next else from
}

internal fun Door.busy(upload: Upload?) =
    this is Door.Withdrawing || upload is Upload.Claimed || (upload as? Upload.Running)?.view?.closeEnabled == false

internal class UploadEntry(
    private val app: Application, private val store: RecordStore, private val parent: CoroutineScope, shared: String,
    connect: () -> ChatLine = { ChatLine(app, store.uploads) },
) {
    fun question(show: Boolean) {
        if (show) move(Door.Question) else if (door == Door.Question) move(Door.Outside)
    }
    var inboxLine by mutableStateOf<com.drstanfield.healthroadmap.bridge.InboxLine?>(null)
    val inbox get() = store.inbox
    val topics = Json.parseToJsonElement(shared).jsonObject.getValue("uploadLabsPlacements").jsonArray.map { it.jsonPrimitive.content }
    private val line by lazy(connect)
    fun word(key: String) = line.uploadConsent.getValue(key).jsonPrimitive.content
    val words get() = line.uploadConsent
    var door by mutableStateOf<Door>(Door.Outside)
        private set
    private fun move(next: Door) { door = transition(door, next) }

    private lateinit var seen: Seen
    private var generation = 0L
    private lateinit var visit: CoroutineScope
    val key get() = visit.coroutineContext.job
    private fun valid() = store.uploadRecord(seen, generation) != null

    fun ready(sync: CloudStep.Status?) = store.syncPage == null || (sync != null && sync.status != "connecting")

    fun open() {
        if (door != Door.Outside || !ready(store.latestSync?.answer)) return
        seen = store.open?.seen ?: return
        generation = store.eraser.generation.value
        val owner = Any()
        if (!valid() || inbox?.claim(owner) == false) return
        visit = CoroutineScope(parent.coroutineContext + Job(parent.coroutineContext.job))
        key.invokeOnCompletion { inbox?.release(owner) }
        visit.launch {
            launch { store.erasures.first(); changed() }
            merge(store.eraser.generation.filter { it != generation }.map {}, store.state.filter { !valid() }.map {})
                .collect {
                    val upload = (door as? Door.Review)?.runner?.state?.value
                    door = transition(door, Door.Changed, upload)
                    if (door == Door.Changed) visit.cancel()
                }
        }
        work { if (withContext(Dispatchers.IO) { line.labsAgreed() }) Door.Sources else Door.Consent }
    }

    private fun changed() {
        move(Door.Changed)
        visit.cancel()
    }

    fun close() {
        if (door == Door.Outside) return
        if (door == Door.Question) return question(false)
        move(Door.Outside)
        visit.cancel()
    }

    private fun work(action: suspend CoroutineScope.() -> Door) {
        val busy = Door.Busy()
        move(busy)
        if (door !== busy) return
        visit.launch {
            val next = runCatching { action() }.getOrDefault(Door.Failed)
            ensureActive()
            if (valid()) move(next) else changed()
            if (next == Door.Failed) visit.cancel()
        }
    }

    fun withdraw() {
        val runner = (door as? Door.Review)?.runner
        if (door.busy(runner?.state?.value)) return
        val pending = Door.Withdrawing()
        move(pending)
        if (door !== pending) return
        visit.cancel()
        parent.launch(start = CoroutineStart.UNDISPATCHED) {
            val stopped = runner?.withdraw() ?: store.withdrawUpload(line::withdrawLabs)
            if (door === pending) {
                if (stopped) close() else move(Door.StillSharing)
            }
        }
    }

    fun agree() {
        if (door != Door.Consent) return
        work {
            check(store.uploadConsent(seen, generation) {
                ensureActive()
                line.agreeLabs()
            })
            Door.Sources
        }
    }

    fun pick(camera: Boolean, launch: (Door.Picking) -> Unit) {
        if (door != Door.Sources || !valid()) return
        val job = key
        work {
            val rules = FileRules(checkNotNull(store.uploads.uploadRules()))
            ensureActive()
            check(valid() && line.labsAgreed())
            val cache = UploadCache(app, rules)
            job.invokeOnCompletion { cache.close() }
            val pick = Door.Picking(cache, if (camera) Capture(cache) else null)
            move(pick)
            launch(pick)
            door
        }
    }

    fun picked(pick: Door.Picking, read: UploadCache.() -> List<HeldFile>) = review(pick) {
        val files = runInterruptible(Dispatchers.IO) { pick.cache.read() }
        ensureActive()
        check(valid() && line.labsAgreed())
        if (files.isEmpty()) return@review null
        val held = PhoneUploads(pick.cache, store.uploads, files)
        seen = checkNotNull(store.uploadRecord(seen, generation)).seen
        UploadRunner(visit, store, seen, held, line, pick.cache.root, generation)
    }

    fun review(pick: Door.Picking, prepare: suspend CoroutineScope.() -> UploadRunner?) {
        if (door !== pick || !valid()) return
        work {
            val runner = visit.prepare() ?: run {
                close()
                return@work Door.Outside
            }
            runner.pick()
            Door.Review(runner)
        }
    }
}
