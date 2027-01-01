package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.SharedWords

/** The record's text and what the engine drew from it. Never a data class: its text would print the record. */
class OpenRecord(val text: String, val health: Health, val choices: Map<String, String>, val session: Long? = null) {
    /** What a sheet opened now shows. The sheet keeps it until its save. */
    val seen: Seen get() = health.screen.myData.run { Seen(health.erase, eraseEpoch ?: 0, unitSystem, lpaUnit.orEmpty(), choices, session) }
}

/** An edit's numbers are read in these, whatever has changed since the sheet opened. `erase` is the record's erase identity, `choices` the per-test units. */
class Seen(val erase: String, val epoch: Long, val units: String, val lpaUnit: String, val choices: Map<String, String>, val session: Long? = null) {
    /** The same erase, in the units `now` shows. */
    fun inUnitsOf(now: Seen) = Seen(erase, epoch, now.units, now.lpaUnit, now.choices, session)
}

internal sealed interface LaunchDraft {
    data object Waiting : LaunchDraft
    data class Open(val session: Long) : LaunchDraft
    data object Ended : LaunchDraft
}

internal sealed interface LaunchEvent {
    data class Opened(val session: Long) : LaunchEvent
    data object End : LaunchEvent
}

internal fun transition(state: LaunchDraft, event: LaunchEvent): LaunchDraft = when (event) {
    LaunchEvent.End -> LaunchDraft.Ended
    is LaunchEvent.Opened -> when (state) {
        LaunchDraft.Waiting -> LaunchDraft.Open(event.session)
        is LaunchDraft.Open -> if (state.session == event.session) state else LaunchDraft.Ended
        LaunchDraft.Ended -> state
    }
}

internal fun LaunchDraft.accepts(seen: Seen, record: OpenRecord) = seen.session == record.session ||
    (this is LaunchDraft.Open && seen.session == null && record.session == session && seen.erase == record.seen.erase)

sealed interface StoreState {
    data object Opening : StoreState

    data object NoRecord : StoreState

    sealed interface Open : StoreState {
        val record: OpenRecord

        /** False from a write the disk did not confirm until the next one it does. A power cut may still bring back an older record. */
        val confirmed: Boolean
    }

    data class Ready(override val record: OpenRecord, override val confirmed: Boolean = true) : Open

    /** `record` is the one from before the save. */
    data class Saving(override val record: OpenRecord, override val confirmed: Boolean = true) : Open

    /** A file that did not load is read again. The others leave this state only when the person deletes them. `reason` is the engine's own words. */
    data class Closed(val why: Why, val reason: String? = null) : StoreState {
        val heading get() = if (why == Why.DidNotLoad) SharedWords.DID_NOT_LOAD else SharedWords.NOT_OPENED
        val words get() = if (why == Why.DidNotLoad) SharedWords.DID_NOT_LOAD_DETAIL else listOfNotNull(SharedWords.NOT_OPENED_DETAIL, reason).joinToString(" ")
    }

    enum class Why { Newer, Damaged, DidNotLoad }
}

sealed interface StoreEvent {
    data object CreateBegan : StoreEvent
    data object SaveBegan : StoreEvent
    data object RetryBegan : StoreEvent

    /** With no `confirmed` nothing was written, so that stays as it was. */
    data class Landed(val record: OpenRecord, val confirmed: Boolean? = null) : StoreEvent

    /** The person deleted everything, and `record` is the empty one in its place. */
    data class Erased(val record: OpenRecord, val confirmed: Boolean) : StoreEvent
    data object FoundNone : StoreEvent
    data class CannotOpen(val closed: StoreState.Closed) : StoreEvent
}

fun transition(state: StoreState, event: StoreEvent): StoreState = when (state) {
    StoreState.Opening, is StoreState.Saving -> when (event) {
        is StoreEvent.Landed -> StoreState.Ready(event.record, event.confirmed ?: (state as? StoreState.Open)?.confirmed ?: true)
        is StoreEvent.Erased -> StoreState.Ready(event.record, event.confirmed)
        StoreEvent.FoundNone -> StoreState.NoRecord
        is StoreEvent.CannotOpen -> event.closed
        StoreEvent.CreateBegan, StoreEvent.SaveBegan, StoreEvent.RetryBegan -> state
    }
    StoreState.NoRecord -> if (event == StoreEvent.CreateBegan) StoreState.Opening else state
    is StoreState.Ready -> if (event == StoreEvent.SaveBegan) StoreState.Saving(state.record, state.confirmed) else state
    is StoreState.Closed -> when {
        event is StoreEvent.Erased -> StoreState.Ready(event.record, event.confirmed)
        event == StoreEvent.RetryBegan && state.why == StoreState.Why.DidNotLoad -> StoreState.Opening
        else -> state
    }
}

/** Goes to the caller that asked, and is kept nowhere. */
sealed interface SaveResult {
    data object Saved : SaveResult

    /** The new record is in place, but a power cut may still bring back the old one. */
    data object NotConfirmed : SaveResult

    /** `existingId` is the row that holds the day already. */
    class Refused(val words: String, val existingId: String?) : SaveResult

    data class NotSaved(val reason: RecordResult.Reason = RecordResult.Reason.Other) : SaveResult
}

/** What to say when it was not saved, or may not be. Null when it was. */
val SaveResult.problem: String?
    get() = when (this) {
        SaveResult.Saved -> null
        is SaveResult.Refused -> words
        SaveResult.NotConfirmed -> SharedWords.NOT_CONFIRMED
        is SaveResult.NotSaved -> SharedWords.NOT_SAVED
    }
