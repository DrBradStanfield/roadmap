package com.drstanfield.healthroadmap.upload

import android.app.Application
import androidx.compose.runtime.*
import com.drstanfield.healthroadmap.chat.ChatLine
import com.drstanfield.healthroadmap.record.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*

internal sealed interface Door {
    data object Outside : Door
    class Busy : Door
    data object Consent : Door
    data object Sources : Door
    class Picking(val cache: UploadCache, val shot: Capture?) : Door
    class Review(val runner: UploadRunner) : Door { val controls = ReviewControls() }
    data object Failed : Door
}

internal fun transition(from: Door, next: Door): Door = when (next) {
    Door.Outside -> next
    is Door.Busy -> if (from is Door.Review || from is Door.Busy) from else next
    Door.Failed -> if (from == Door.Outside) from else next
    else -> if (from is Door.Busy) next else from
}

internal class UploadEntry(
    private val app: Application, private val store: RecordStore, private val parent: CoroutineScope, shared: String,
) {
    val topics = Json.parseToJsonElement(shared).jsonObject.getValue("uploadLabsPlacements").jsonArray.map { it.jsonPrimitive.content }
    private val line by lazy { ChatLine(app, store.uploads) }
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

    fun open() {
        if (door != Door.Outside) return
        seen = store.open?.seen ?: return
        generation = store.eraser.generation.value
        if (!valid()) return
        visit = CoroutineScope(parent.coroutineContext + Job(parent.coroutineContext.job))
        visit.launch {
            merge(store.erasures, store.eraser.generation.filter { it != generation }.map {}).first()
            close()
        }
        work { if (withContext(Dispatchers.IO) { line.labsAgreed() }) Door.Sources else Door.Consent }
    }

    fun close() {
        if (door == Door.Outside) return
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
            if (valid()) move(next) else close()
            if (next == Door.Failed) visit.cancel()
        }
    }

    fun consent(agree: Boolean) {
        if (door != (if (agree) Door.Consent else Door.Sources)) return
        work {
            check(store.uploadConsent(seen, generation) {
                ensureActive()
                if (agree) line.agreeLabs() else line.withdrawLabs()
            })
            if (agree) Door.Sources else Door.Consent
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

    fun picked(pick: Door.Picking, read: UploadCache.() -> List<HeldFile>) {
        if (door !== pick || !valid()) return
        work {
            val files = runInterruptible(Dispatchers.IO) { pick.cache.read() }
            ensureActive()
            check(valid() && line.labsAgreed())
            if (files.isEmpty()) {
                close()
                return@work Door.Outside
            }
            val held = PhoneUploads(pick.cache, store.uploads, files)
            val runner = UploadRunner(visit, store, seen, held, line, pick.cache.root, generation)
            runner.pick()
            Door.Review(runner)
        }
    }
}
