package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.entry.Unprinted
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.launch

/** "Delete all my data" (US-83 AC8), one at a time for every screen of the app. */
sealed interface Erase {
    data object Idle : Erase

    data object Erasing : Erase

    /** The app cannot read the file. Only these very bytes may go, once the person says so. */
    class ConfirmingLocal(val bytes: ByteArray) : Unprinted(), Erase

    /** Stays until the person has seen it. */
    data class Finished(val outcome: EraseOutcome) : Erase
}

sealed interface EraseOutcome {
    data object Deleted : EraseOutcome
    data object ChatPending : EraseOutcome
    data object BothPending : EraseOutcome
    data object NotConfirmed : EraseOutcome
    data object NotRead : EraseOutcome
    data object NotSaved : EraseOutcome
}

internal val Erase.recordDeleted get() = this is Erase.Finished && (outcome == EraseOutcome.Deleted ||
    outcome == EraseOutcome.ChatPending || outcome is CloudErase.Landed)

sealed interface EraseEvent {
    data object Asked : EraseEvent
    data object Interrupted : EraseEvent

    /** The file that `Erasing` found and left as it was. */
    class FoundDamaged(val bytes: ByteArray) : Unprinted(), EraseEvent

    /** The person said yes to removing the damaged file. */
    data object Confirmed : EraseEvent
    data class Ended(val outcome: EraseOutcome) : EraseEvent

    /** Cancel on the damaged file's question, or OK on the outcome. */
    data object Closed : EraseEvent
}

/** `damaged` holds the bytes the person agreed to remove, or null when none were asked about. */
class RunErase(val damaged: ByteArray?) : Unprinted()

fun transition(state: Erase, event: EraseEvent): Pair<Erase, RunErase?> = when (state) {
    Erase.Idle -> when (event) {
        EraseEvent.Asked -> Erase.Erasing to RunErase(null)
        EraseEvent.Interrupted -> Erase.Finished(CloudErase.Unknown) to null
        else -> state to null
    }
    Erase.Erasing -> when (event) {
        is EraseEvent.FoundDamaged -> Erase.ConfirmingLocal(event.bytes) to null
        is EraseEvent.Ended -> Erase.Finished(event.outcome) to null
        else -> state to null
    }
    is Erase.ConfirmingLocal -> when (event) {
        EraseEvent.Confirmed -> Erase.Erasing to RunErase(state.bytes)
        EraseEvent.Closed -> Erase.Idle to null
        else -> state to null
    }
    is Erase.Finished -> (if (event == EraseEvent.Closed) Erase.Idle else state) to null
}

/** Its scope is its own, so a screen that goes away stops nothing. */
class Eraser(private val erase: suspend (RunErase) -> EraseEvent) {
    private val starts = MutableStateFlow(0L)
    internal val generation = starts.asStateFlow()

    @Synchronized
    internal fun invalidateChats() { starts.value++ }

    @Synchronized
    internal fun accepts(at: Long) = starts.value == at && held.value != Erase.Erasing

    private val held = MutableStateFlow<Erase>(Erase.Idle)
    val state: StateFlow<Erase> = held.asStateFlow()
    private val scope = CoroutineScope(Dispatchers.IO)

    @Synchronized
    fun send(event: EraseEvent) {
        val (next, effect) = transition(held.value, event)
        if (effect != null) starts.value++
        held.value = next
        if (effect != null) scope.launch { send(erase(effect)) }
    }
}

internal val RecordStore.changedErase
    get() = state.mapNotNull { (it as? StoreState.Open)?.record?.health?.erase }.distinctUntilChanged().drop(1)

internal val Eraser.replacements
    get() = state.filter { it.recordDeleted || it is Erase.Finished && it.outcome in setOf(EraseOutcome.NotConfirmed, EraseOutcome.BothPending) }

/**
 * Each time what was opened or typed over the record must go: it was erased, here or from elsewhere.
 * A damaged file's new record can have the erase identity of the one before it, so an erase of this app's own counts too.
 */
val RecordStore.erasures: Flow<Unit>
    get() = merge(changedErase, eraser.replacements).map {}
