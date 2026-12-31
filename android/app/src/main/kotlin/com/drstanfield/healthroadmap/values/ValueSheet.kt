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
class Shown(val row: MyDataRow, val correcting: MetricHistoryRow?, val seen: Seen, val now: String? = correcting?.value, val named: NamedTest? = null) {
    /** A lab result keeps the unit it was reported in, which can differ from its test's newest. */
    val unit: String get() = named?.unit ?: correcting?.unit ?: row.unit

    fun inUnit(unit: String) = Shown(row, correcting, seen, now, named?.let { NamedTest(it.units, unit) })
}

/** Where the person is. `TOP_TYPED` lasts until they do anything else: only a key moves them on to a blood pressure's bottom number. */
enum class Place { TOP, TOP_TYPED, BOTTOM }

/** One value being added or corrected. `bottom` is a blood pressure's second number, and `text` its first. */
data class ValueSheet(val shown: Shown, val day: LocalDate, val text: String = "", val bottom: String = "", val at: Place = Place.TOP, val turn: Turn = Turn()) : Unprinted()

sealed interface ValueEvent : EntryEvent.Typed {
    data class TextChanged(val text: String, val bottom: Boolean = false) : Unprinted(), ValueEvent
    data class Focused(val bottom: Boolean) : ValueEvent
    data class DayPicked(val day: LocalDate) : Unprinted(), ValueEvent

    /** The unit of a test the record does not hold yet, picked or typed. */
    data class UnitNamed(val unit: String) : Unprinted(), ValueEvent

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
    is ValueEvent.TextChanged -> when {
        event.text == (if (event.bottom) bottom else text) -> this to null
        event.bottom -> copy(bottom = event.text, at = Place.BOTTOM, turn = turn.changed()) to EntryEffect.Judge
        else -> copy(text = event.text, at = Place.TOP_TYPED, turn = turn.changed()) to EntryEffect.Judge
    }
    is ValueEvent.Focused -> if (event.bottom == (at == Place.BOTTOM)) this to null else copy(at = if (event.bottom) Place.BOTTOM else Place.TOP, turn = turn.changed(turn.words)) to EntryEffect.Judge
    is ValueEvent.DayPicked -> copy(day = event.day, at = if (at == Place.TOP_TYPED) Place.TOP else at, turn = turn.changed()) to EntryEffect.Judge
    is ValueEvent.UnitNamed -> if (shown.named == null || event.unit == shown.unit) this to null else copy(shown = shown.inUnit(event.unit), turn = turn.changed()) to EntryEffect.Judge
    is ValueEvent.UnitTapped -> copy(turn = turn.saving()) to EntryEffect.SwitchUnits(event.to)
    is ValueEvent.UnitLanded -> this to null
}
