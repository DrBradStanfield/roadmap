package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.record.Seen

/** A change made on My health itself. */
class Tap(val change: SupplementChange, val seen: Seen)

/** What the person is doing with their supplements. */
sealed interface Supplements {
    /** `words` say why the last change was not saved, until they are read. */
    data class Idle(val words: String? = null) : Supplements
    data class Saving(val tap: Tap) : Unprinted(), Supplements
    data class Open(val page: SupplementPage) : Unprinted(), Supplements

    /** Asks before it is stopped. */
    data class Stopping(val sheet: SupplementPage.Sheet) : Unprinted(), Supplements
}

sealed interface SupplementsEvent {
    data class RenameFailed(val words: String) : Unprinted(), SupplementsEvent
    data class Tapped(val tap: Tap) : Unprinted(), SupplementsEvent
    data class Landed(val tap: Tap, val words: String?) : Unprinted(), SupplementsEvent
    data class PageOpened(val page: SupplementPage) : Unprinted(), SupplementsEvent
    data class Asked(val opened: Opened, val event: EntryEvent) : Unprinted(), SupplementsEvent
    data object StopTapped : SupplementsEvent
    data object Confirmed : SupplementsEvent
    data object Closed : SupplementsEvent
    data object Erased : SupplementsEvent
}

sealed interface SupplementsEffect {
    data class Save(val tap: Tap) : Unprinted(), SupplementsEffect
    data class Ask(val effect: EntryEffect, val page: SupplementPage) : Unprinted(), SupplementsEffect
    data class Stop(val opened: Opened.Taken) : Unprinted(), SupplementsEffect
}

fun transition(state: Supplements, event: SupplementsEvent): Pair<Supplements, SupplementsEffect?> = if (event == SupplementsEvent.Erased) Supplements.Idle() to null else when (state) {
    is Supplements.Idle -> when (event) {
        is SupplementsEvent.RenameFailed -> Supplements.Idle(event.words) to null
        is SupplementsEvent.Tapped -> Supplements.Saving(event.tap) to SupplementsEffect.Save(event.tap)
        is SupplementsEvent.PageOpened -> Supplements.Open(event.page) to SupplementsEffect.Ask(EntryEffect.Judge, event.page)
        SupplementsEvent.Closed -> Supplements.Idle() to null
        else -> state to null
    }
    is Supplements.Saving -> (if (event is SupplementsEvent.Landed && event.tap === state.tap) Supplements.Idle(event.words) else state) to null
    is Supplements.Open -> {
        val page = state.page
        when {
            event == SupplementsEvent.Closed && !page.turn.busy -> Supplements.Idle() to null
            event == SupplementsEvent.StopTapped && !page.turn.busy && page is SupplementPage.Sheet -> Supplements.Stopping(page) to null
            event !is SupplementsEvent.Asked || event.opened !== page.opened -> state to null
            event.event is EntryEvent.Saved -> (if (page.turn.busy) Supplements.Idle() else state) to null
            else -> page.on(event.event).let { (next, effect) -> Supplements.Open(next) to effect?.let { SupplementsEffect.Ask(it, next) } }
        }
    }
    is Supplements.Stopping -> when (event) {
        SupplementsEvent.Confirmed -> Supplements.Open(state.sheet.run { copy(turn = turn.saving()) }) to SupplementsEffect.Stop(state.sheet.opened)
        SupplementsEvent.Closed -> Supplements.Open(state.sheet) to SupplementsEffect.Ask(EntryEffect.Judge, state.sheet)
        else -> state to null
    }
}
