package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.health.id
import java.time.LocalDate

/** What the person is doing to a test's values. */
sealed interface Values {
    /** `words` say why the unit of `row` did not change. `revision` is the last sheet's, so an answer that comes late for that one never fits the next. */
    data class Idle(val words: String? = null, val row: String? = null, val revision: Int = 0) : Unprinted(), Values

    /** No sheet opens while a unit is changing. */
    data class Switching(val row: String, val revision: Int) : Unprinted(), Values

    data class Open(val sheet: ValueSheet) : Values
}

sealed interface ValuesEvent {
    /** A new value starts on `day`. */
    data class Opened(val shown: Shown, val day: LocalDate) : Unprinted(), ValuesEvent
    data object Closed : ValuesEvent
    data class UnitTapped(val shown: Shown, val to: String) : Unprinted(), ValuesEvent
    data class UnitLanded(val words: String?) : ValuesEvent
    data object WordsRead : ValuesEvent
    data class Asked(val event: EntryEvent) : ValuesEvent
}

sealed interface ValuesEffect {
    data class SwitchUnits(val shown: Shown, val to: String) : Unprinted(), ValuesEffect
    data class Ask(val effect: EntryEffect, val sheet: ValueSheet) : ValuesEffect
}

fun transition(state: Values, event: ValuesEvent): Pair<Values, ValuesEffect?> = when (state) {
    is Values.Idle -> when (event) {
        is ValuesEvent.Opened -> ValueSheet(event.shown, event.day, turn = Turn(state.revision + 1)).let { Values.Open(it) to ValuesEffect.Ask(EntryEffect.Judge, it) }
        is ValuesEvent.UnitTapped -> Values.Switching(event.shown.row.id, state.revision) to ValuesEffect.SwitchUnits(event.shown, event.to)
        ValuesEvent.WordsRead -> Values.Idle(revision = state.revision) to null
        else -> state to null
    }
    is Values.Switching -> if (event is ValuesEvent.UnitLanded) Values.Idle(event.words, state.row, state.revision) to null else state to null
    is Values.Open -> state.sheet.let { sheet ->
        val closed = Values.Idle(revision = sheet.turn.revision)
        when {
            event == ValuesEvent.Closed -> (if (sheet.turn.busy) state else closed) to null
            event !is ValuesEvent.Asked -> state to null
            event.event is EntryEvent.Saved -> (if (sheet.turn.busy) closed else state) to null
            else -> sheet.on(event.event).let { (next, effect) -> Values.Open(next) to effect?.let { ValuesEffect.Ask(it, next) } }
        }
    }
}
