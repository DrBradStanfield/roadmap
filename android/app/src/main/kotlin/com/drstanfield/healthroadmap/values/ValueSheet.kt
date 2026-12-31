package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.entry.on
import com.drstanfield.healthroadmap.record.Seen
import java.time.LocalDate

/**
 * What a sheet shows, all from one drawing of the record, and frozen until the person changes a unit in the sheet itself.
 * `correcting` is the value to correct, or null to add one. `now` is what it says in this unit.
 */
class Shown(val row: MyDataRow, val correcting: MetricHistoryRow?, val seen: Seen, val now: String? = correcting?.value) {
    /** A lab result keeps the unit it was reported in, which can differ from its test's newest. */
    val unit: String get() = correcting?.unit ?: row.unit
}

/** One value being added or corrected. */
data class ValueSheet(val shown: Shown, val day: LocalDate, val text: String = "", val turn: Turn = Turn()) : Unprinted()

sealed interface ValueEvent : EntryEvent.Typed {
    data class TextChanged(val text: String) : Unprinted(), ValueEvent
    data class DayPicked(val day: LocalDate) : Unprinted(), ValueEvent

    /** `to` is an Lp(a) unit, "si" or "conventional". */
    data class UnitTapped(val to: String) : ValueEvent

    /** `shown` is in the unit the record is now in. `words` say why it is not the one asked for. */
    data class UnitLanded(val shown: Shown, val words: String?) : ValueEvent
}

/** A new unit keeps the digits, as on the iPhone. */
fun ValueSheet.on(event: EntryEvent): Pair<ValueSheet, EntryEffect?> = when (event) {
    is ValueEvent.UnitLanded -> if (turn.busy) copy(shown = event.shown, turn = turn.changed(event.words)) to EntryEffect.Judge else this to null
    is ValueEvent -> if (turn.open) changedBy(event) else this to null
    else -> turn.on(event).let { (next, effect) -> copy(turn = next) to effect }
}

private fun ValueSheet.changedBy(event: ValueEvent): Pair<ValueSheet, EntryEffect?> = when (event) {
    is ValueEvent.TextChanged -> if (event.text == text) this to null else copy(text = event.text, turn = turn.changed()) to EntryEffect.Judge
    is ValueEvent.DayPicked -> copy(day = event.day, turn = turn.changed()) to EntryEffect.Judge
    is ValueEvent.UnitTapped -> copy(turn = turn.saving()) to EntryEffect.SwitchUnits(event.to)
    is ValueEvent.UnitLanded -> this to null
}
