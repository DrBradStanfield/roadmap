package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.onboarding.AboutYou.Height
import com.drstanfield.healthroadmap.onboarding.AboutYou.Saving
import com.drstanfield.healthroadmap.onboarding.AboutYou.Showing
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC5. */
class AboutYouTest {
    @Test
    fun everyStateAnswersEveryEvent() {
        val edit = EngineEdit.Profile(sex = "male")
        val question = Question(HEIGHT, old, blank)
        val events = listOf(AboutYouEvent.Picked(edit), AboutYouEvent.Saved, AboutYouEvent.NotSaved("No."), AboutYouEvent.HeightOpened(question), AboutYouEvent.HeightClosed, AboutYouEvent.Erased)
        val judging = AboutYouEffect.Ask(EntryEffect.Judge)
        val open = Height(question)
        val busy = Height(question.copy(turn = Turn(entry = Entry.Saving)))
        val table = mapOf(
            Showing("No.") to listOf(Saving to AboutYouEffect.Save(edit), Showing("No.") to null, Showing("No.") to null, open to judging, Showing("No.") to null, Showing() to null),
            Saving to listOf(Saving to null, Showing() to null, Showing("No.") to null, Saving to null, Saving to null, Showing() to null),
            open to listOf(open to null, open to null, open to null, open to null, Showing() to null, Showing() to null),
            busy to listOf(busy to null, Showing() to null, busy to null, busy to null, busy to null, Showing() to null),
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("$state on $event", next, transition(state, event)) }
        val answered = transition(open, AboutYouEvent.Asked(EntryEvent.Answered(0, good)))
        assertEquals(Height(question.copy(turn = Turn(entry = Entry.Judged(good)))) to null, answered)
    }
}
