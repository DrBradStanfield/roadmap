package com.drstanfield.healthroadmap.healthconnect

import androidx.compose.runtime.mutableStateMapOf
import androidx.lifecycle.ViewModel
import com.drstanfield.healthroadmap.healthconnect.LiveEvent.*
import com.drstanfield.healthroadmap.healthconnect.LiveState.*
import java.io.File
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.merge

internal class LostGrant(val metric: Metric) : SecurityException()

/** Hourly steps are cut from this instant, so it is a local midnight. Without the history permission Health Connect stops at 30 days. */
internal fun firstMidnight(now: Instant, zone: ZoneId): Instant {
    val day = now.atZone(zone).toLocalDate()
    val start = day.minusDays(29).atStartOfDay(zone).toInstant()
    return if (Duration.between(start, now) <= Duration.ofDays(30)) start else day.minusDays(28).atStartOfDay(zone).toInstant()
}

internal class LiveAccess(private val mark: File, val reader: LiveReader) {
    @Volatile var revision = 0L
        private set
    val disconnected = MutableSharedFlow<Unit>()

    fun connected() = mark.isFile

    @Synchronized
    fun connect(allowed: () -> Boolean) = allowed() && (mark.createNewFile() || connected())

    @Synchronized
    private fun clear(): Boolean {
        if (!mark.delete() && mark.exists()) return false
        revision++
        return true
    }

    suspend fun erase(): Boolean {
        if (!clear()) return false
        try {
            // Before Android 14 another app answers this, and every save waits behind an erase.
            withTimeoutOrNull(2_000) { reader.revoke() }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            // With the mark gone even a surviving grant cannot start a read.
        } finally {
            disconnected.emit(Unit)
        }
        return true
    }
}

internal class LiveModel(
    private val access: LiveAccess,
    erasures: Flow<Unit>,
    private val generation: () -> Long,
    private val allowed: (Long) -> Boolean,
    main: CoroutineDispatcher = Dispatchers.Main.immediate,
    private val io: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    private val scope = CoroutineScope(main + SupervisorJob())
    private val work = CoroutineScope(main + SupervisorJob(scope.coroutineContext.job))
    private val reader = access.reader
    private val held = MutableStateFlow<LiveState>(Away)
    val state = held.asStateFlow()

    private val views = mutableStateMapOf<String, FitnessView>()

    fun view(key: String, opening: String): FitnessView = views[key] ?: FitnessView.Opening(opening)

    fun change(key: String, opening: String, event: FitnessEvent) {
        if (held.value is Showing) views[key] = transition(view(key, opening), event)
    }

    init {
        scope.launch { merge(erasures, access.disconnected).collect { stop(Erase) } }
    }

    override fun onCleared() = scope.cancel()

    private fun send(event: LiveEvent) {
        held.value = transition(held.value, event)
        when (event) {
            Erase -> views.clear()
            Leave -> views.keys.toList().forEach { key ->
                views[key] = transition(views.getValue(key), FitnessEvent.ClearSelection)
            }
            else -> Unit
        }
    }

    private fun stop(event: LiveEvent) {
        work.coroutineContext.cancelChildren()
        send(event)
    }

    fun leave() {
        if (held.value !is Requesting && held.value !is Answered) stop(Leave)
    }

    fun resume() {
        if (held.value !is Checking) refresh()
    }

    fun refresh() {
        val sheet = held.value as? Answered
        if (held.value is Requesting) return
        val ticket = Ticket()
        stop(Return(ticket))
        run(ticket, Failure.Availability) {
            val status = withContext(io) { reader.availability() }
            if (status is Availability.Missing) send(Missing(ticket, status))
            else run(ticket, Failure.Permission) {
                val connected = withContext(io) {
                    if (sheet == null) access.connected() else access.connect {
                        sheet.ticket.revision == access.revision && allowed(sheet.ticket.generation)
                    }
                }
                if (!connected) send(Unmarked(ticket))
                else if (sheet != null && sheet.grants.isEmpty()) permissions(ticket, emptySet())
                else {
                    val current = withContext(io) { reader.grants() }
                    permissions(ticket, sheet?.grants?.intersect(current) ?: current)
                }
            }
        }
    }

    fun connect(wanted: Grants = Metric.entries.toSet(), launch: (Ticket) -> Unit) {
        val ticket = Ticket(generation(), access.revision, wanted)
        if (!allowed(ticket.generation)) return
        send(Connect(ticket))
        if ((held.value as? Requesting)?.ticket != ticket) return
        try {
            launch(ticket)
        } catch (_: Exception) {
            send(ErrorResult(ticket, Failure.Permission))
        }
    }

    fun answer(ticket: Ticket, grants: Grants) = send(Sheet(ticket, grants))

    private fun permissions(ticket: Ticket, grants: Grants) {
        val read = Ticket()
        send(Permissions(ticket, grants, read))
        (held.value as? Reading)?.takeIf { it.ticket == read }?.let(::read)
    }

    private fun read(state: Reading): Unit = run(state.ticket, Failure.Read) {
        try {
            val rows = withContext(io) {
                val now = Instant.now()
                reader.read(state.grants, firstMidnight(now, ZoneId.systemDefault()), now)
            }
            val checked = withContext(io) { if (access.connected()) reader.grants() else emptySet() }
            send(Finished(state.ticket, checked, rows))
        } catch (lost: LostGrant) {
            send(Revoked(state.ticket, setOf(lost.metric), Ticket()))
            (held.value as? Reading)?.let(::read)
        }
    }

    private fun run(ticket: Ticket, reason: Failure, action: suspend () -> Unit) {
        work.launch {
            try {
                action()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: SecurityException) {
                send(Permissions(ticket, emptySet(), Ticket()))
                send(Revoked(ticket, Metric.entries.toSet(), Ticket()))
            } catch (_: Exception) {
                send(ErrorResult(ticket, reason))
            }
        }
    }
}
