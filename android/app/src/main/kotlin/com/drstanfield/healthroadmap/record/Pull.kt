package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.BuildConfig
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

internal sealed interface Pull {
    data object Idle : Pull
    data object Refreshing : Pull
    data object Draining : Pull

    enum class Event { Start, Timeout, Done }

    fun transition(event: Event): Pull = when (event) {
        Event.Start -> if (this == Idle) Refreshing else this
        Event.Timeout -> if (this == Refreshing) Draining else this
        Event.Done -> Idle
    }
}

internal class PullParts(cloud: (suspend () -> Unit)?, live: (suspend () -> Unit)?, engine: (suspend () -> Unit)?) {
    val tasks = listOfNotNull(cloud, live, engine)
    val available get() = tasks.isNotEmpty()
}

internal class Pulls(private val limit: Long = BuildConfig.UPDATE_PULL_MILLIS) {
    private val held = MutableStateFlow<Pull>(Pull.Idle)
    val state = held.asStateFlow()

    fun start(scope: CoroutineScope, parts: PullParts) {
        if (!parts.available || !held.compareAndSet(Pull.Idle, Pull.Idle.transition(Pull.Event.Start))) return
        scope.launch {
            val jobs = parts.tasks.map { task -> launch { runCatching { task() } } }
            if (withTimeoutOrNull(limit) { jobs.joinAll() } == null) {
                held.update { it.transition(Pull.Event.Timeout) }
            }
        }.invokeOnCompletion { held.update { it.transition(Pull.Event.Done) } }
    }
}
