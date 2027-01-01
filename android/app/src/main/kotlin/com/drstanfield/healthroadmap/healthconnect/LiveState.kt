package com.drstanfield.healthroadmap.healthconnect

import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.healthconnect.LiveEvent.*
import com.drstanfield.healthroadmap.healthconnect.LiveState.*

// A fresh identity per operation, even across erase and reconnect.
internal class Ticket(val generation: Long = 0, val revision: Long = 0, val wanted: Grants = Metric.entries.toSet()) {
    val key = java.util.UUID.randomUUID().toString()
}

internal sealed interface LiveState {
    data object NotConnected : LiveState
    data class Unavailable(val reason: Availability.Missing) : LiveState
    data class Checking(val ticket: Ticket, val previous: Grants = emptySet()) : LiveState
    data class Requesting(val ticket: Ticket, val previous: Grants = emptySet()) : LiveState
    data class Answered(val ticket: Ticket, val grants: Grants) : LiveState
    data object Denied : LiveState
    data object Away : LiveState

    sealed interface Granted : LiveState {
        val ticket: Ticket
        val grants: Grants
    }
    data class Reading(override val ticket: Ticket, override val grants: Grants) : Granted
    data class NothingFound(override val ticket: Ticket, override val grants: Grants) : Granted
    data class Showing(override val ticket: Ticket, override val grants: Grants, val readings: Readings) : Unprinted(), Granted
    data class Failed(override val ticket: Ticket, val reason: Failure, override val grants: Grants) : Granted
}

internal enum class Failure { Availability, Permission, Read }

internal sealed interface LiveEvent {
    data class Return(val ticket: Ticket) : LiveEvent
    data class Missing(val ticket: Ticket, val reason: Availability.Missing) : LiveEvent
    data class Unmarked(val ticket: Ticket) : LiveEvent
    data class Connect(val ticket: Ticket) : LiveEvent
    data class Sheet(val ticket: Ticket, val grants: Grants) : LiveEvent
    data class Permissions(val ticket: Ticket, val grants: Grants, val read: Ticket) : LiveEvent
    data class Finished(val ticket: Ticket, val checked: Grants, val readings: Readings) : Unprinted(), LiveEvent
    data class ErrorResult(val ticket: Ticket, val reason: Failure) : LiveEvent
    data class Revoked(val observed: Ticket, val metrics: Grants, val retry: Ticket) : LiveEvent
    data object Leave : LiveEvent
    data object Erase : LiveEvent
}

private fun showing(ticket: Ticket, grants: Grants, rows: Readings): LiveState {
    if (grants.isEmpty()) return Denied
    val allowed = rows.only(grants)
    return if (allowed.empty()) NothingFound(ticket, grants) else Showing(ticket, grants, allowed)
}

private fun Granted.without(event: Revoked): LiveState {
    val remaining = grants - event.metrics
    if (remaining == grants) return this
    if (remaining.isEmpty()) return Denied
    return when (this) {
        is Showing -> showing(ticket, remaining, readings)
        is NothingFound -> NothingFound(ticket, remaining)
        is Reading -> Reading(event.retry, remaining)
        is Failed -> copy(grants = remaining)
    }
}

internal fun transition(state: LiveState, event: LiveEvent): LiveState = when (event) {
    Erase -> NotConnected
    Leave -> Away
    is Return -> when (state) {
        is Requesting -> state
        is Answered -> Checking(event.ticket, state.grants)
        else -> Checking(event.ticket, (state as? Granted)?.grants.orEmpty())
    }
    is Missing -> if (state is Checking && state.ticket == event.ticket) Unavailable(event.reason) else state
    is Unmarked -> if (state is Checking && state.ticket == event.ticket) NotConnected else state
    is Connect -> when {
        state == NotConnected -> Requesting(event.ticket)
        state is Granted && (state is Showing || state is NothingFound) && Metric.sleep !in state.grants ->
            Requesting(event.ticket, state.grants)
        else -> state
    }
    is Sheet -> if (state is Requesting && state.ticket == event.ticket) Answered(event.ticket, state.previous + event.grants) else state
    is Permissions -> when {
        (state !is Checking || state.ticket != event.ticket) && (state !is Requesting || state.ticket != event.ticket) -> state
        event.grants.isEmpty() -> Denied
        else -> Reading(event.read, event.grants.toSet())
    }
    is Finished -> if (state is Reading && state.ticket == event.ticket) {
        showing(state.ticket, state.grants intersect event.checked, event.readings)
    } else state
    is ErrorResult -> when {
        state is Reading && state.ticket == event.ticket -> Failed(event.ticket, event.reason, state.grants)
        state is Checking && state.ticket == event.ticket -> Failed(event.ticket, event.reason, state.previous)
        state is Requesting && state.ticket == event.ticket -> Failed(event.ticket, event.reason, state.previous)
        else -> state
    }
    is Revoked -> if (state is Granted && state.ticket == event.observed) state.without(event) else state
}
