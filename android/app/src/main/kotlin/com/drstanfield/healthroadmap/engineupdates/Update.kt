package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.BuildConfig
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.job
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.selects.onTimeout
import kotlinx.coroutines.selects.select

internal sealed interface Update {
    data object Idle : Update
    data object Checking : Update
    data class Pulling(val until: Long) : Update
    sealed interface Waiting : Update
    data object Pending : Waiting
    data class Requested(val until: Long) : Waiting
    sealed interface Cover : Update
    data object Frozen : Cover
    class Restarting(val waiting: Waiting) : Cover {
        val drawn = CompletableDeferred<Unit>()
    }
    data object Retired : Update

    /** The mode under a restart cover, so the check behind the cover asks what the first one asked. */
    val uncovered: Update get() = if (this is Restarting) waiting else this

    enum class Action { Check, Pull, Found, Freeze, Retire, Finish, Tick }

    fun transition(action: Action, now: Long, cover: Cover = Frozen): Update = when (action) {
        Action.Check -> if (this == Idle || this is Waiting) Checking else this
        Action.Pull -> if (this == Idle || this == Checking || this is Waiting) Pulling(now + BuildConfig.UPDATE_PULL_MILLIS) else this
        Action.Found -> when (this) {
            Checking -> Pending
            is Pulling -> if (now < until) Requested(until) else Pending
            else -> this
        }
        Action.Tick -> if (this is Requested && now >= until) Pending else this
        Action.Freeze -> if (this is Waiting) cover else this
        Action.Retire -> if (this == Frozen) Retired else this
        Action.Finish -> Idle
    }
}

internal class UpdateLoop(
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    private val downloader: () -> EngineDownloader,
) {
    private val held = MutableStateFlow<Update>(Update.Idle)
    val state = held.asStateFlow()
    private class Request(val at: Long, val answer: CompletableDeferred<Unit> = CompletableDeferred())
    private val pulls = Channel<Request>(1, onUndeliveredElement = { it.answer.complete(Unit) })
    private val owner = Mutex()

    suspend fun pull() {
        val request = Request(clock())
        val mode = synchronized(pulls) {
            if (!owner.isLocked) return
            val current = held.updateAndGet {
                if (it == Update.Checking) it.transition(Update.Action.Pull, request.at) else it
            }
            if (current is Update.Cover) return
            if (current !is Update.Pulling && !pulls.trySend(request).isSuccess) return
            current
        }
        if (mode is Update.Pulling) state.first { it !== mode }
        else request.answer.await()
    }

    fun send(action: Update.Action, now: Long = clock(), cover: Update.Cover = Update.Frozen) =
        held.update { it.transition(action, now, cover) }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private suspend fun next(wait: Long): Request? = select {
        pulls.onReceive { it }
        onTimeout(wait) { null }
    }

    suspend fun run(
        newer: suspend () -> Boolean,
        interval: suspend () -> Long = { checkSeconds },
        swap: suspend (Job) -> Unit,
    ) {
        owner.lock()
        try {
            val job = currentCoroutineContext().job
            val release = runCatching(downloader).getOrNull() ?: return
            send(Update.Action.Check)
            if (newer() && job.isActive) {
                send(Update.Action.Found)
                swap(job)
                send(Update.Action.Check)
            }
            while (job.isActive) {
                val mode = state.value
                if (mode == Update.Checking || mode is Update.Pulling) {
                    if (mode is Update.Pulling) release.pull(job) else release.foreground(job, interval())
                    send(if (job.isActive && newer()) Update.Action.Found else Update.Action.Finish)
                }
                if (mode is Update.Requested) send(Update.Action.Tick)
                if (state.value is Update.Waiting && job.isActive) swap(job)
                val wait = release.waitMillis(interval())
                val wake = if (state.value is Update.Waiting) minOf(wait, 1000L) else wait
                val pulled = next(wake)
                when {
                    pulled != null -> try {
                        send(Update.Action.Pull, pulled.at)
                        if (state.value is Update.Pulling) {
                            release.pull(job)
                            send(if (job.isActive && newer()) Update.Action.Found else Update.Action.Finish)
                        }
                    } finally {
                        pulled.answer.complete(Unit)
                    }
                    wake == wait -> send(Update.Action.Check)
                }
            }
        } finally {
            synchronized(pulls) {
                send(Update.Action.Finish)
                pulls.tryReceive().getOrNull()?.answer?.complete(Unit)
                owner.unlock()
            }
        }
    }
}
