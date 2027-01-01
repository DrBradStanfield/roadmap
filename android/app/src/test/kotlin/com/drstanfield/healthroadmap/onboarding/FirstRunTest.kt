package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanAnswer
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.BIRTH
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.SEX
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.bridge.OnboardingPlanStep
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.onboarding.FirstRun.Asking
import com.drstanfield.healthroadmap.onboarding.FirstRun.Deciding
import com.drstanfield.healthroadmap.onboarding.FirstRun.Done
import com.drstanfield.healthroadmap.onboarding.FirstRun.Starting
import com.drstanfield.healthroadmap.onboarding.FirstRun.Welcome
import com.drstanfield.healthroadmap.onboarding.FirstRunEffect.Ask
import com.drstanfield.healthroadmap.onboarding.FirstRunEffect.Create
import com.drstanfield.healthroadmap.onboarding.FirstRunEffect.Finish
import com.drstanfield.healthroadmap.onboarding.FirstRunEffect.Resume
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.Asked
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.BackTapped
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.Finished
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.FoundNoRecord
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.Landed
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.NotPlanned
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.NotStarted
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.NothingToAsk
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.Planned
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.StartTapped
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent.StartedOver
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC5. */
class FirstRunTest {
    private val steps = listOf(SEX, BIRTH, HEIGHT, WEIGHT)
    private val plan = OnboardingPlanAnswer(true, emptyList(), SEX, steps.mapIndexed { i, step -> OnboardingPlanStep(step, steps.getOrNull(i + 1), steps.getOrNull(i - 1)) })
    private val judge = Ask(EntryEffect.Judge)

    private fun at(step: OnboardingPlanPage, entry: Entry = Entry.Waiting(), revision: Int = 3) = Asking(plan, Question(step, old, blank, Turn(revision, entry)))

    @Test
    fun everyStateAnswersEveryEvent() {
        val events = listOf(FoundNoRecord, NothingToAsk, Planned(plan, old, blank), NotPlanned, StartTapped, NotStarted("No."), Landed(plan, new), BackTapped(BIRTH), Finished, FirstRunEvent.ErasedHere, FirstRunEvent.Erased, StartedOver)
        val first = at(SEX, revision = 0) to judge
        val again = { state: FirstRun -> List(events.size - 1) { state to null } + (Deciding to Resume) }
        val opening = { state: FirstRun -> listOf(Welcome() to null, Done to null, first, FirstRun.Failed to null, state to null, Welcome("No.") to null, state to null, state to null, state to null, state to null, state to null, state to null) }
        val waiting = at(BIRTH)
        val saving = at(BIRTH, Entry.Saving)
        val table = mapOf(
            Deciding to opening(Deciding),
            Starting to opening(Starting),
            Welcome() to events.map { if (it == StartTapped) Starting to Create else Welcome() to null },
            FirstRun.WaitingForIdle to again(FirstRun.WaitingForIdle),
            Done to events.map {
                // US-83 AC8, US-54 AC7
                when (it) {
                    FirstRunEvent.ErasedHere -> FirstRun.WaitingForIdle to null
                    FirstRunEvent.Erased, StartedOver -> Deciding to Resume
                    else -> Done to null
                }
            },
            FirstRun.Failed to again(FirstRun.Failed),
            waiting to events.map {
                when (it) {
                    is BackTapped -> at(SEX, revision = 4) to judge
                    FirstRunEvent.ErasedHere, FirstRunEvent.Erased -> Deciding to Resume
                    else -> waiting to null
                }
            },
            saving to events.map {
                when (it) {
                    is Landed -> at(HEIGHT, revision = 4).run { copy(question = question.copy(record = new)) } to judge
                    Finished -> Done to null
                    FirstRunEvent.ErasedHere, FirstRunEvent.Erased -> Deciding to Resume
                    else -> saving to null
                }
            },
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("${state::class.simpleName} on ${event::class.simpleName}", next, transition(state, event)) }
    }

    @Test
    fun theLastSavedAnswerFinishesAndAFailedFinishStays() {
        val saving = at(WEIGHT, Entry.Saving)
        assertEquals(saving to Finish, transition(saving, Landed(plan, new)))
        val (stayed, effect) = transition(saving, Asked(EntryEvent.Failed("No.", new)))
        assertEquals(Entry.Waiting("No."), (stayed as Asking).question.entry)
        assertEquals(judge, effect)
    }

    @Test
    fun backGoesOneQuestionAndNeverFromAPageThatIsLeavingOrSavingOrFirst() {
        for ((step, before) in steps.drop(1).zip(steps)) assertEquals(before, (transition(at(step), BackTapped(step)).first as Asking).question.step)
        for (state in listOf(at(SEX), at(BIRTH, Entry.Saving))) assertEquals(state to null, transition(state, BackTapped(state.question.step)))
        assertEquals("a second tap on the page that left", at(BIRTH) to null, transition(at(BIRTH), BackTapped(HEIGHT)))
    }
}
