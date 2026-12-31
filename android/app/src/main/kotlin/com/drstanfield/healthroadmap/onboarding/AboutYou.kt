package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent

/** The person's own details, each saved as it is picked. */
sealed interface AboutYou {
    /** `words` say why the last pick was not saved. */
    data class Showing(val words: String? = null) : AboutYou

    data object Saving : AboutYou

    data class Height(val question: Question) : AboutYou
}

sealed interface AboutYouEvent {
    data class Picked(val edit: EngineEdit.Profile) : AboutYouEvent
    data object Saved : AboutYouEvent
    data class NotSaved(val words: String) : AboutYouEvent
    data class HeightOpened(val question: Question) : AboutYouEvent
    data object HeightClosed : AboutYouEvent
    data class Asked(val event: EntryEvent) : AboutYouEvent

    /** The record these details were in is erased. */
    data object Erased : AboutYouEvent
}

sealed interface AboutYouEffect {
    data class Save(val edit: EngineEdit.Profile) : AboutYouEffect
    data class Ask(val effect: EntryEffect) : AboutYouEffect
}

fun transition(state: AboutYou, event: AboutYouEvent): Pair<AboutYou, AboutYouEffect?> = if (event == AboutYouEvent.Erased) AboutYou.Showing() to null else when (state) {
    is AboutYou.Showing -> when (event) {
        is AboutYouEvent.Picked -> AboutYou.Saving to AboutYouEffect.Save(event.edit)
        is AboutYouEvent.HeightOpened -> AboutYou.Height(event.question) to AboutYouEffect.Ask(EntryEffect.Judge)
        else -> state to null
    }
    AboutYou.Saving -> when (event) {
        AboutYouEvent.Saved -> AboutYou.Showing() to null
        is AboutYouEvent.NotSaved -> AboutYou.Showing(event.words) to null
        else -> state to null
    }
    is AboutYou.Height -> when (event) {
        AboutYouEvent.HeightClosed -> if (state.question.busy) state to null else AboutYou.Showing() to null
        AboutYouEvent.Saved -> if (state.question.busy) AboutYou.Showing() to null else state to null
        is AboutYouEvent.Asked -> state.question.on(event.event).let { (next, effect) -> AboutYou.Height(next) to effect?.let(AboutYouEffect::Ask) }
        else -> state to null
    }
}
