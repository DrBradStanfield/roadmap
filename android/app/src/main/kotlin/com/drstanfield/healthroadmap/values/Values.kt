package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.health.Removal
import com.drstanfield.healthroadmap.health.id
import java.time.LocalDate

/** What the person is doing to a test's values. */
sealed interface Values {
    val revision: Int

    /** `words` say why a change on the page of `row` was not saved. `revision` is the last sheet's, so an answer that comes late for that one never fits the next. */
    data class Idle(val words: String? = null, val row: String? = null, override val revision: Int = 0) : Unprinted(), Values

    /** Asks before a value goes. */
    data class Removing(val removal: Removal, override val revision: Int) : Unprinted(), Values

    /** A new unit or a removal is under way, and no sheet opens. */
    data class Changing(val row: String, override val revision: Int) : Unprinted(), Values

    /** Add blood test, before a test is picked. */
    data class Searching(val search: TestSearch) : Values {
        override val revision get() = search.turn.revision
    }

    data class Moved(val words: String, val row: String, val day: String, override val revision: Int) : Unprinted(), Values

    data class Moving(val source: MoveSource, override val revision: Int, val flow: MoveFlow = MoveFlow.Unasked) : Unprinted(), Values

    data class Open(val sheet: ValueSheet) : Values {
        override val revision get() = sheet.turn.revision
    }
}

sealed interface ValuesEvent {
    class MoveTapped(val source: MoveSource) : ValuesEvent
    /** A new value starts on `day`. */
    data class Opened(val shown: Shown, val day: LocalDate) : Unprinted(), ValuesEvent
    data object SearchOpened : ValuesEvent
    data class SearchTyped(val text: String) : Unprinted(), ValuesEvent

    /** `answer` is null when the engine could not say. */
    data class Found(val revision: Int, val answer: BloodTestSearch?) : Unprinted(), ValuesEvent
    data object Closed : ValuesEvent
    data class UnitTapped(val shown: Shown, val to: String) : Unprinted(), ValuesEvent
    data class RemoveTapped(val removal: Removal) : Unprinted(), ValuesEvent
    data object Confirmed : ValuesEvent
    data class Landed(val words: String?) : ValuesEvent
    data object WordsRead : ValuesEvent

    /** The record these values were over is erased. */
    data object Erased : ValuesEvent
    /** `of` is the revision the model answers for. */
    data class Asked(val event: EntryEvent, val of: Int? = null) : ValuesEvent
}

sealed interface ValuesEffect {
    class Preview(val panel: Panel, val reading: MoveView.Reading) : ValuesEffect
    class Move(val sheet: Values.Moving) : ValuesEffect
    data class Search(val search: TestSearch) : Unprinted(), ValuesEffect
    data class SwitchUnits(val shown: Shown, val to: String) : Unprinted(), ValuesEffect
    data class Remove(val removal: Removal) : Unprinted(), ValuesEffect
    data class Ask(val effect: EntryEffect, val sheet: ValueSheet) : ValuesEffect
}

fun transition(state: Values, event: ValuesEvent): Pair<Values, ValuesEffect?> = if (event == ValuesEvent.Erased) Values.Idle(revision = state.revision) to null else when (state) {
    is Values.Idle -> when (event) {
        is ValuesEvent.MoveTapped -> Values.Moving(event.source, state.revision + 1) to null
        is ValuesEvent.Opened -> event.open(state)
        ValuesEvent.SearchOpened -> searching(TestSearch(turn = Turn(state.revision + 1)))
        is ValuesEvent.UnitTapped -> Values.Changing(event.shown.row.id, state.revision) to ValuesEffect.SwitchUnits(event.shown, event.to)
        is ValuesEvent.RemoveTapped -> Values.Removing(event.removal, state.revision) to null
        ValuesEvent.WordsRead -> Values.Idle(revision = state.revision) to null
        else -> state to null
    }
    is Values.Searching -> when (event) {
        is ValuesEvent.SearchTyped -> state.search.typed(event.text)?.let(::searching) ?: (state to null)
        is ValuesEvent.Found -> Values.Searching(state.search.answered(event.revision, event.answer)) to null
        is ValuesEvent.Opened -> if (state.search.offers(event.shown)) event.open(state) else state to null
        ValuesEvent.Closed -> Values.Idle(revision = state.revision) to null
        else -> state to null
    }
    is Values.Removing -> when (event) {
        ValuesEvent.Confirmed -> Values.Changing(state.removal.page, state.revision) to ValuesEffect.Remove(state.removal)
        ValuesEvent.Closed -> Values.Idle(revision = state.revision) to null
        else -> state to null
    }
    is Values.Changing -> if (event is ValuesEvent.Landed) Values.Idle(event.words, state.row, state.revision) to null else state to null
    is Values.Moved -> transition(Values.Idle(revision = state.revision), event)
    is Values.Moving -> state.on(event)
    is Values.Open -> state.sheet.let { sheet ->
        val closed = Values.Idle(revision = state.revision)
        when {
            event == ValuesEvent.Closed -> (if (sheet.turn.busy) state else closed) to null
            event !is ValuesEvent.Asked || (event.of != null && event.of != state.revision) -> state to null
            event.event is EntryEvent.Saved -> (if (sheet.turn.busy) closed else state) to null
            else -> sheet.on(event.event).let { (next, effect) -> Values.Open(next) to effect?.let { ValuesEffect.Ask(it, next) } }
        }
    }
}

private fun searching(search: TestSearch) = Values.Searching(search) to ValuesEffect.Search(search)

/** A blood pressure to correct opens on its saved pair. */
private fun ValuesEvent.Opened.open(over: Values): Pair<Values, ValuesEffect> =
    ValueSheet(shown, day, shown.correcting?.systolic.orEmpty(), shown.correcting?.diastolic.orEmpty(), turn = Turn(over.revision + 1)).let { Values.Open(it) to ValuesEffect.Ask(EntryEffect.Judge, it) }
