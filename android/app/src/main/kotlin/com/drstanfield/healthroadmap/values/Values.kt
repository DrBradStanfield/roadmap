package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import java.time.LocalDate

/** What the person is doing to a test's values. */
sealed interface Values {
    /** `words` say why a unit did not change. `revision` is the last sheet's, so an answer that comes late for that one never fits the next. */
    data class Idle(val words: String? = null, val revision: Int = 0) : Values

    /** No sheet opens until the new unit is in, so none shows the old one. */
    data class Switching(val revision: Int) : Values

    data class Open(val sheet: ValueSheet) : Values
}

sealed interface ValuesEvent {
    /** A new value starts on `day`. */
    data class Opened(val shown: Shown, val day: LocalDate) : Unprinted(), ValuesEvent
    data object Closed : ValuesEvent
    data class UnitTapped(val row: MyDataRow, val to: String) : Unprinted(), ValuesEvent
    data class UnitLanded(val words: String?) : ValuesEvent
    data object WordsRead : ValuesEvent
    data class Asked(val event: EntryEvent) : ValuesEvent
}

sealed interface ValuesEffect {
    data class SwitchUnits(val row: MyDataRow, val to: String) : Unprinted(), ValuesEffect
    data class Ask(val effect: EntryEffect, val sheet: ValueSheet) : ValuesEffect
}

fun transition(state: Values, event: ValuesEvent): Pair<Values, ValuesEffect?> = when (state) {
    is Values.Idle -> when (event) {
        is ValuesEvent.Opened -> ValueSheet(event.shown, event.day, turn = Turn(state.revision + 1)).let { Values.Open(it) to ValuesEffect.Ask(EntryEffect.Judge, it) }
        is ValuesEvent.UnitTapped -> Values.Switching(state.revision) to ValuesEffect.SwitchUnits(event.row, event.to)
        ValuesEvent.WordsRead -> state.copy(words = null) to null
        else -> state to null
    }
    is Values.Switching -> if (event is ValuesEvent.UnitLanded) Values.Idle(event.words, state.revision) to null else state to null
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
