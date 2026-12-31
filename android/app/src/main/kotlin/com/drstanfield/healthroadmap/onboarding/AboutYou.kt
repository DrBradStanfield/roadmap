package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.AlcoholAnswers
import com.drstanfield.healthroadmap.bridge.AlcoholChoice
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.record.Seen

/** The person's own details, each saved as it is picked. */
sealed interface AboutYou {
    /** `words` say why the last pick was not saved. */
    data class Showing(val words: String? = null) : AboutYou

    /** `asked` by the alcohol suggestion, on a page with no line of its own for what went wrong. */
    data class Saving(val asked: Boolean = false) : AboutYou

    data class Height(val question: Question) : AboutYou

    /** The alcohol suggestion's Dismiss asks before it saves. `seen` is the record it was tapped over. */
    data class Asking(val words: AlcoholWords, val seen: Seen) : Unprinted(), AboutYou

    /** What came of that question, until the person has read it: why the suggestion stays, or why the answer was not saved. */
    data class Telling(val words: String, val notSaved: Boolean) : Unprinted(), AboutYou
}

sealed interface AboutYouEvent {
    data class Picked(val edit: EngineEdit) : Unprinted(), AboutYouEvent
    data object Saved : AboutYouEvent
    data class NotSaved(val words: String) : AboutYouEvent
    data class HeightOpened(val question: Question) : AboutYouEvent
    data class DismissTapped(val words: AlcoholWords, val seen: Seen) : Unprinted(), AboutYouEvent
    data class Chosen(val choice: AlcoholChoice) : Unprinted(), AboutYouEvent

    /** The person leaves the height, the alcohol question or what came of it. */
    data object Closed : AboutYouEvent
    data class Asked(val event: EntryEvent) : AboutYouEvent

    /** The record these details were in is erased. */
    data object Erased : AboutYouEvent
}

sealed interface AboutYouEffect {
    /** With no `seen` it is saved over the record now open. */
    data class Save(val edit: EngineEdit, val seen: Seen? = null) : Unprinted(), AboutYouEffect
    data class Ask(val effect: EntryEffect) : AboutYouEffect
}

fun transition(state: AboutYou, event: AboutYouEvent): Pair<AboutYou, AboutYouEffect?> = if (event == AboutYouEvent.Erased) AboutYou.Showing() to null else when (state) {
    is AboutYou.Showing -> when (event) {
        is AboutYouEvent.Picked -> AboutYou.Saving() to AboutYouEffect.Save(event.edit)
        is AboutYouEvent.HeightOpened -> AboutYou.Height(event.question) to AboutYouEffect.Ask(EntryEffect.Judge)
        is AboutYouEvent.DismissTapped -> AboutYou.Asking(event.words, event.seen) to null
        else -> state to null
    }
    is AboutYou.Saving -> when (event) {
        AboutYouEvent.Saved -> AboutYou.Showing() to null
        is AboutYouEvent.NotSaved -> (if (state.asked) AboutYou.Telling(event.words, notSaved = true) else AboutYou.Showing(event.words)) to null
        else -> state to null
    }
    is AboutYou.Height -> when (event) {
        AboutYouEvent.Closed -> if (state.question.busy) state to null else AboutYou.Showing() to null
        AboutYouEvent.Saved -> if (state.question.busy) AboutYou.Showing() to null else state to null
        is AboutYouEvent.Asked -> state.question.on(event.event).let { (next, effect) -> AboutYou.Height(next) to effect?.let(AboutYouEffect::Ask) }
        else -> state to null
    }
    is AboutYou.Asking -> when (event) {
        is AboutYouEvent.Chosen -> if (event.choice.answer == null) {
            AboutYou.Telling(state.words.stillDrinks, notSaved = false) to null
        } else {
            AboutYou.Saving(asked = true) to AboutYouEffect.Save(EngineEdit.Alcohol(event.choice.answer), state.seen)
        }
        AboutYouEvent.Closed -> AboutYou.Showing() to null
        else -> state to null
    }
    is AboutYou.Telling -> (if (event == AboutYouEvent.Closed) AboutYou.Showing() else state) to null
}

/** health-core's `ALCOHOL_ANSWERS`. One that a later engine adds is not offered. */
val ALCOHOL_ANSWERS = setOf("none", "drinks")

/** A choice with no answer saves nothing. */
val AlcoholWords.offered: List<AlcoholChoice> get() = choices.orEmpty().filter { it.answer == null || it.answer in ALCOHOL_ANSWERS }

/** What Dismiss is called. Null, and so no Dismiss, when there is no question this app can ask. */
val AlcoholWords.opensWith: String? get() = dismiss.takeIf { offered.isNotEmpty() }

/** About you's choices, each with its words. Null clears the answer. */
val AlcoholAnswers.offered: Map<String?, String> get() = mapOf<String?, String>(null to unanswered) + options.filter { it.value in ALCOHOL_ANSWERS }.associate { it.value to it.label }
