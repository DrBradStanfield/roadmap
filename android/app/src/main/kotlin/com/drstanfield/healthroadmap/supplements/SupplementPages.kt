package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.bridge.SupplementChoice
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.SupplementListWords
import com.drstanfield.healthroadmap.bridge.SupplementSearchOption
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.entry.on
import com.drstanfield.healthroadmap.health.plain
import com.drstanfield.healthroadmap.record.Seen

/** A page as it was opened. A late answer names the one it is for. */
sealed interface Opened {
    val seen: Seen

    /** A supplement the person takes. `own` is a suggested row's own name, where the page also asks which one it is. */
    class Taken(val entry: SupplementEntry, val own: String?, val words: SupplementListWords?, val day: String?, val units: List<String>, override val seen: Seen) : Opened {
        fun start() = SupplementDraft(entry.name.takeIf { own != null && it != own }.orEmpty(), entry.dose?.plain().orEmpty(), entry.unit)

        /** One saved outside the list stays, first in it. Null is none. */
        fun units(none: String): Map<String?, String> = mapOf<String?, String>(null to none) + (listOfNotNull(entry.unit) + units).associateWith { it }
    }

    class Search(val choices: List<SupplementChoice>, val taken: List<String>, override val seen: Seen) : Opened
}

data class SupplementDraft(val name: String, val dose: String, val unit: String?) : Unprinted()

/** A page over My health, with what is typed in it. */
sealed interface SupplementPage {
    val opened: Opened
    val turn: Turn

    data class Sheet(override val opened: Opened.Taken, val draft: SupplementDraft = opened.start(), override val turn: Turn = Turn()) : Unprinted(), SupplementPage

    /** `found` is what the engine lists for `text` once `turn` is judged, and for the text before it until then. */
    data class Search(
        override val opened: Opened.Search,
        val text: String = "",
        val found: List<SupplementSearchOption> = emptyList(),
        val chosen: SupplementSearchOption? = null,
        override val turn: Turn = Turn(),
    ) : Unprinted(), SupplementPage
}

sealed interface SupplementEvent : EntryEvent.Typed {
    data class DraftChanged(val draft: SupplementDraft) : Unprinted(), SupplementEvent
    data class TextChanged(val text: String) : Unprinted(), SupplementEvent

    /** `options` is null when the engine could not say. */
    data class Found(val revision: Int, val options: List<SupplementSearchOption>?) : Unprinted(), SupplementEvent
    data class Chosen(val option: SupplementSearchOption) : Unprinted(), SupplementEvent
}

fun SupplementPage.on(event: EntryEvent): Pair<SupplementPage, EntryEffect?> = when (this) {
    is SupplementPage.Sheet -> when {
        event !is SupplementEvent -> turn.on(event).let { (next, effect) -> copy(turn = next) to effect }
        event is SupplementEvent.DraftChanged && turn.open && event.draft != draft -> copy(draft = event.draft, turn = turn.changed()) to EntryEffect.Judge
        else -> this to null
    }
    is SupplementPage.Search -> when {
        event !is SupplementEvent -> turn.on(event).let { (next, effect) -> copy(turn = next) to effect }
        event is SupplementEvent.TextChanged && turn.open && event.text != text -> copy(text = event.text, turn = turn.changed()) to EntryEffect.Judge
        event is SupplementEvent.Found && event.revision == turn.revision ->
            copy(found = event.options ?: found, turn = turn.on(EntryEvent.Answered(event.revision, event.options?.let { Verdict(null, true, null) })).first) to null
        // Only what is listed for the text as it now stands.
        event is SupplementEvent.Chosen && turn.canSave && event.option in found -> copy(chosen = event.option, turn = turn.saving()) to EntryEffect.SaveAnswer
        else -> this to null
    }
}
