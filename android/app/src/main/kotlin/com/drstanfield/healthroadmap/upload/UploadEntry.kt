package com.drstanfield.healthroadmap.upload

import android.app.Application
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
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
    data object Consent : Door
    data object Sources : Door
    sealed interface Selection : Door { val cache: UploadCache }
    class Picking(override val cache: UploadCache) : Selection
    class Camera(override val cache: UploadCache, val pages: List<HeldFile>, val shot: Capture) : Selection
    class Pages(override val cache: UploadCache, val pages: List<HeldFile>) : Selection {
        val more get() = pages.size < checkNotNull(cache.rules.limits.pdfPages)
    }
    class Problem(val key: String) : Door
    class Review(val runner: UploadRunner) : Door { val controls = ReviewControls() }
    data object Changed : Door
    data object Failed : Door
}

internal fun transition(from: Door, next: Door, upload: Upload? = null): Door = when (next) {
    Door.Outside -> next
    is Door.Withdrawing -> if (from == Door.Outside || from is Door.Withdrawing) from else next
    Door.Changed -> when (from) {
        is Door.Review -> if (upload.keepsResult()) from else next
        is Door.Busy, Door.Consent, Door.Sources, is Door.Selection -> next
        else -> from
    }
    Door.StillSharing -> if (from is Door.Withdrawing) next else from
    is Door.Busy -> when (from) {
        Door.Outside, Door.Consent, Door.Sources, is Door.Selection -> next
        else -> from
    }
    is Door.Problem, Door.Failed -> if (from is Door.Busy || from is Door.Selection) next else from
    else -> if (from is Door.Busy) next else from
}

internal fun Door.busy(upload: Upload?) =
    this is Door.Withdrawing || upload is Upload.Claimed || (upload as? Upload.Running)?.view?.closeEnabled == false

internal class UploadEntry(
    private val app: Application, private val store: RecordStore, private val parent: CoroutineScope, shared: String,
    connect: () -> ChatLine = { ChatLine(app, store.uploads) },
) {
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
        if (!valid()) return
        visit = CoroutineScope(parent.coroutineContext + Job(parent.coroutineContext.job))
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
        move(Door.Outside)
        visit.cancel()
    }

    private fun work(action: suspend CoroutineScope.() -> Door) {
        val busy = Door.Busy()
        move(busy)
        if (door !== busy) return
        visit.launch {
            val next = runCatching { action() }.getOrElse {
                if (it is ReadFailure && it.reason in words) Door.Problem(it.reason) else Door.Failed
            }
            ensureActive()
            if (valid()) move(next) else changed()
            if (next == Door.Failed || next is Door.Problem) visit.cancel()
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

    private fun begin(launch: (UploadCache) -> Unit) {
        if (door != Door.Sources || !valid()) return
        val job = key
        work {
            val rules = FileRules(checkNotNull(store.uploads.uploadRules()))
            ensureActive()
            check(valid() && line.labsAgreed())
            val cache = UploadCache(app, rules)
            job.invokeOnCompletion { cache.close() }
            launch(cache)
            door
        }
    }

    fun pick(launch: (Door.Picking) -> Unit) = begin { cache ->
        val pick = Door.Picking(cache)
        move(pick)
        launch(pick)
    }

    fun camera(launcher: ActivityResultLauncher<Uri>) {
        fun take(cache: UploadCache, pages: List<HeldFile>) {
            val next = Door.Camera(cache, pages, Capture(cache))
            move(next)
            next.shot.launch(launcher)
        }
        when (val from = door) {
            Door.Sources -> begin { take(it, emptyList()) }
            is Door.Pages -> if (from.more && valid()) work {
                take(from.cache, from.pages)
                door
            }
            else -> Unit
        }
    }

    fun taken(from: Door.Camera, taken: Boolean) {
        if (door !== from || !valid()) return
        work {
            val page = runInterruptible(Dispatchers.IO) { from.shot.result(taken) }
            if (page == null && from.pages.isEmpty()) {
                close()
                return@work Door.Outside
            }
            if (page != null && !page.file.isFile) throw ReadFailure("unreadable")
            Door.Pages(from.cache, from.pages + listOfNotNull(page))
        }
    }

    fun done(from: Door.Pages) = review(from) {
        val report = runInterruptible(Dispatchers.IO) { from.cache.scan(word("scanName"), from.pages) }
        runner(from.cache, listOf(report))
    }

    fun folder(from: Door.Picking, tree: Uri) = review(from) {
        val files = from.cache.folder(tree, word("folderEntries").toInt()) {
            checkNotNull(store.uploads.uploadVerdicts(it)).files
        }
        runner(from.cache, files)
    }

    fun picked(pick: Door.Picking, read: UploadCache.() -> List<HeldFile>) = review(pick) {
        runner(pick.cache, runInterruptible(Dispatchers.IO) { pick.cache.read() })
    }

    private suspend fun runner(cache: UploadCache, files: List<HeldFile>): UploadRunner? {
        currentCoroutineContext().ensureActive()
        check(valid() && line.labsAgreed())
        if (files.isEmpty()) return null
        val held = PhoneUploads(cache, store.uploads, files)
        seen = checkNotNull(store.uploadRecord(seen, generation)).seen
        return UploadRunner(visit, store, seen, held, line, cache.root, generation)
    }

    fun review(pick: Door.Selection, prepare: suspend CoroutineScope.() -> UploadRunner?) {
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
