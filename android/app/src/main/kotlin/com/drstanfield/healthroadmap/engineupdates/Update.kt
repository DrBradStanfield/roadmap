package com.drstanfield.healthroadmap.engineupdates

import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

internal sealed interface Update {
    data object Idle : Update
    data object Checking : Update
    data object Pulling : Update
    data object Pending : Update
    data object Frozen : Update
    data object Retired : Update

    enum class Action { Check, Pull, Found, Freeze, Retire, Finish }

    fun transition(action: Action): Update = when (action) {
        Action.Check -> if (this == Idle || this == Pending) Checking else this
        Action.Pull -> if (this == Idle || this == Pending) Pulling else this
        Action.Found -> if (this == Checking || this == Pulling) Pending else this
        Action.Freeze -> if (this == Pending) Frozen else this
        Action.Retire -> if (this == Frozen) Retired else this
        Action.Finish -> Idle
    }
}

internal class UpdateLoop(private val downloader: () -> EngineDownloader) {
    private val held = MutableStateFlow<Update>(Update.Idle)
    val state = held.asStateFlow()
    private val pulls = Channel<Unit>(Channel.CONFLATED)
    private val owner = Mutex()

    fun pull() {
        if (state.value == Update.Idle || state.value == Update.Pending) pulls.trySend(Unit)
    }

    fun send(action: Update.Action) = held.update { it.transition(action) }

    suspend fun run(newer: suspend () -> Boolean, swap: suspend (Job) -> Unit) = owner.withLock {
        val job = currentCoroutineContext().job
        val release = runCatching(downloader).getOrNull() ?: return@withLock
        try {
            send(Update.Action.Check)
            if (newer() && job.isActive) {
                send(Update.Action.Found)
                swap(job)
                send(Update.Action.Check)
            }
            while (job.isActive) {
                val mode = state.value
                if (mode == Update.Checking || mode == Update.Pulling) {
                    if (mode == Update.Pulling) release.pull(job) else release.foreground(job)
                    send(if (job.isActive && newer()) Update.Action.Found else Update.Action.Finish)
                }
                if (state.value == Update.Pending && job.isActive) swap(job)
                val wait = release.waitMillis()
                val wake = if (state.value == Update.Pending) minOf(wait, 1000L) else wait
                when {
                    withTimeoutOrNull(wake) { pulls.receive() } != null -> send(Update.Action.Pull)
                    wake == wait -> send(Update.Action.Check)
                }
            }
        } finally {
            pulls.tryReceive()
            send(Update.Action.Finish)
        }
    }
}
