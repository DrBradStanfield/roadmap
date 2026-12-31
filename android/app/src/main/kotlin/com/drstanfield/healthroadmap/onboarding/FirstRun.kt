package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanAnswer
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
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

    data object Done : FirstRun
}

sealed interface FirstRunEvent {
    data object FoundNoRecord : FirstRunEvent
    data object NothingToAsk : FirstRunEvent
    data class Planned(val plan: OnboardingPlanAnswer, val record: OpenRecord, val draft: Draft) : FirstRunEvent
    data object NotPlanned : FirstRunEvent
    data object StartTapped : FirstRunEvent
    data class NotStarted(val words: String) : FirstRunEvent
    data class Asked(val event: QuestionEvent) : FirstRunEvent

    /** An answer is saved. `plan` is made from the record that holds it. */
    data class Landed(val plan: OnboardingPlanAnswer?, val record: OpenRecord) : FirstRunEvent
    data class BackTapped(val from: OnboardingPlanPage) : FirstRunEvent
    data object Finished : FirstRunEvent
}

sealed interface FirstRunEffect {
    data object Create : FirstRunEffect
    data class Ask(val effect: QuestionEffect) : FirstRunEffect
    data object Finish : FirstRunEffect
}

fun transition(state: FirstRun, event: FirstRunEvent): Pair<FirstRun, FirstRunEffect?> = when (state) {
    FirstRun.Deciding, FirstRun.Starting -> when (event) {
        FirstRunEvent.FoundNoRecord -> FirstRun.Welcome() to null
        FirstRunEvent.NothingToAsk -> FirstRun.Done to null
        FirstRunEvent.NotPlanned -> FirstRun.Failed to null
        is FirstRunEvent.NotStarted -> FirstRun.Welcome(event.words) to null
        is FirstRunEvent.Planned -> ask(event.plan, Question(event.plan.first, event.record, event.draft))
        else -> state to null
    }
    is FirstRun.Welcome -> if (event == FirstRunEvent.StartTapped) FirstRun.Starting to FirstRunEffect.Create else state to null
    is FirstRun.Asking -> state.on(event)
    FirstRun.Failed, FirstRun.Done -> state to null
}

private fun FirstRun.Asking.on(event: FirstRunEvent): Pair<FirstRun, FirstRunEffect?> = when (event) {
    is FirstRunEvent.Asked -> question.on(event.event).let { (next, effect) -> copy(question = next) to effect?.let(FirstRunEffect::Ask) }
    is FirstRunEvent.Landed -> when (val next = copy(plan = event.plan ?: plan).next.takeIf { question.busy }) {
        null -> this to FirstRunEffect.Finish.takeIf { question.busy }
        else -> ask(event.plan ?: plan, question.copy(step = next, record = event.record, revision = question.revision + 1, entry = Entry.Waiting()))
    }
    is FirstRunEvent.BackTapped -> previous.takeIf { event.from == question.step && (question.entry is Entry.Waiting || question.entry is Entry.Judged) }
        ?.let { ask(plan, question.copy(step = it, revision = question.revision + 1, entry = Entry.Waiting())) } ?: (this to null)
    FirstRunEvent.Finished -> if (question.busy) FirstRun.Done to null else this to null
    else -> this to null
}

private fun ask(plan: OnboardingPlanAnswer, question: Question) = FirstRun.Asking(plan, question) to FirstRunEffect.Ask(QuestionEffect.Judge)
