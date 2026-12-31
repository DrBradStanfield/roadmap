package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.entry.on

/** A blood test the record does not hold yet. `units` are the ones it can be saved in, and with none the person types it. */
class NamedTest(val units: List<String>, val unit: String = units.firstOrNull().orEmpty()) {
    val typesUnit: Boolean get() = units.isEmpty()
}

/** Add blood test's search. `found` is what the engine lists for `text` once `turn` is judged, and for the text before it until then. */
data class TestSearch(val text: String = "", val found: BloodTestSearch = BloodTestSearch(emptyList(), null), val turn: Turn) : Unprinted() {
    fun typed(next: String) = if (next == text) null else copy(text = next, turn = turn.changed())

    fun answered(revision: Int, answer: BloodTestSearch?) = if (revision != turn.revision) this else
        copy(found = answer ?: found, turn = turn.on(EntryEvent.Answered(revision, answer?.let { Verdict(null, true, null) })).first)

    /** A listed test is always the one shown. A new one counts only for the words as they now stand. */
    fun offers(shown: Shown): Boolean = shown.named?.typesUnit != true || (turn.canSave && shown.row.label == found.add)
}
