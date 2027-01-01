package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanAnswer
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.record.OpenRecord

/** What stands over My health on a phone with no record, until the last first question is saved. */
sealed interface FirstRun {
    data object Deciding : FirstRun

    /** `words` say why Get started did not work. */
    data class Welcome(val words: String? = null) : FirstRun

    data object Starting : FirstRun

    data class Asking(val plan: OnboardingPlanAnswer, val question: Question) : FirstRun {
        val previous: OnboardingPlanPage? get() = plan.steps.find { it.step == question.step }?.previous
        val next: OnboardingPlanPage? get() = plan.steps.find { it.step == question.step }?.next
    }

    /** The engine could not plan the questions. The next launch asks again. */
    data object Failed : FirstRun

    data object WaitingForIdle : FirstRun
    data object Done : FirstRun
}

sealed interface FirstRunEvent {
    data object Connected : FirstRunEvent
    data object FoundNoRecord : FirstRunEvent
    data object NothingToAsk : FirstRunEvent
    data class Planned(val plan: OnboardingPlanAnswer, val record: OpenRecord, val draft: Draft) : FirstRunEvent
    data object NotPlanned : FirstRunEvent
    data object StartTapped : FirstRunEvent
    data class NotStarted(val words: String) : FirstRunEvent
    data class Asked(val event: EntryEvent) : FirstRunEvent

    /** An answer is saved. `plan` is made from the record that holds it. */
    data class Landed(val plan: OnboardingPlanAnswer?, val record: OpenRecord) : FirstRunEvent
    data class BackTapped(val from: OnboardingPlanPage) : FirstRunEvent
    data object Finished : FirstRunEvent

    /** The record the questions were over is erased, and what was typed goes with it. */
    data object Erased : FirstRunEvent
    data object ErasedHere : FirstRunEvent

    /** The erase result has been dismissed. */
    data object StartedOver : FirstRunEvent
}

sealed interface FirstRunEffect {
    data object Create : FirstRunEffect
    data class Ask(val effect: EntryEffect) : FirstRunEffect
    data object Finish : FirstRunEffect

    /** Asks whatever the record as it now is leaves to ask. */
    data object Resume : FirstRunEffect
}

fun transition(state: FirstRun, event: FirstRunEvent): Pair<FirstRun, FirstRunEffect?> = when (state) {
    FirstRun.Deciding, FirstRun.Starting -> when (event) {
        FirstRunEvent.Connected -> FirstRun.Done to null
        FirstRunEvent.FoundNoRecord -> FirstRun.Welcome() to null
        FirstRunEvent.NothingToAsk -> FirstRun.Done to null
        FirstRunEvent.NotPlanned -> FirstRun.Failed to null
        is FirstRunEvent.NotStarted -> FirstRun.Welcome(event.words) to null
        is FirstRunEvent.Planned -> ask(event.plan, Question(event.plan.first, event.record, event.draft))
        else -> state to null
    }
    is FirstRun.Welcome -> when (event) {
        FirstRunEvent.StartTapped -> FirstRun.Starting to FirstRunEffect.Create
        FirstRunEvent.Connected -> FirstRun.Deciding to FirstRunEffect.Resume
        else -> state to null
    }
    is FirstRun.Asking -> state.on(event)
    FirstRun.Failed, FirstRun.Done, FirstRun.WaitingForIdle -> when {
        state == FirstRun.Done && event == FirstRunEvent.ErasedHere -> FirstRun.WaitingForIdle to null
        event == FirstRunEvent.StartedOver -> FirstRun.Deciding to FirstRunEffect.Resume
        state == FirstRun.Done && event == FirstRunEvent.Erased -> FirstRun.Deciding to FirstRunEffect.Resume
        else -> state to null
    }
}

private fun FirstRun.Asking.on(event: FirstRunEvent): Pair<FirstRun, FirstRunEffect?> = when (event) {
    is FirstRunEvent.Asked -> question.on(event.event).let { (next, effect) -> copy(question = next) to effect?.let(FirstRunEffect::Ask) }
    is FirstRunEvent.Landed -> when (val next = copy(plan = event.plan ?: plan).next.takeIf { question.busy }) {
        null -> this to FirstRunEffect.Finish.takeIf { question.busy }
        else -> ask(event.plan ?: plan, question.moved(next, event.record))
    }
    is FirstRunEvent.BackTapped -> previous.takeIf { event.from == question.step && question.turn.open }
        ?.let { ask(plan, question.moved(it)) } ?: (this to null)
    FirstRunEvent.Erased, FirstRunEvent.ErasedHere -> FirstRun.Deciding to FirstRunEffect.Resume
    FirstRunEvent.Finished -> if (question.busy) FirstRun.Done to null else this to null
    else -> this to null
}

private fun ask(plan: OnboardingPlanAnswer, question: Question) = FirstRun.Asking(plan, question) to FirstRunEffect.Ask(EntryEffect.Judge)
