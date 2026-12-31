package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.AlcoholAnswers
import com.drstanfield.healthroadmap.bridge.AlcoholChoice
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormOption
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.onboarding.AboutYou.Asking
import com.drstanfield.healthroadmap.onboarding.AboutYou.Height
import com.drstanfield.healthroadmap.onboarding.AboutYou.Saving
import com.drstanfield.healthroadmap.onboarding.AboutYou.Showing
import com.drstanfield.healthroadmap.onboarding.AboutYou.Telling
import com.drstanfield.healthroadmap.record.Seen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** US-83 AC5. */
class AboutYouTest {
    private val seen = Seen("", 0, "si", "nmol/L", emptyMap())
    private val drinks = AlcoholChoice("I drink", "drinks")
    private val still = AlcoholChoice("I still drink")
    private val words = AlcoholWords("Do you?", "Kept.", "It stays.", listOf(drinks, still, AlcoholChoice("Sometimes", "sometimes")), "Dismiss")

    @Test
    fun everyStateAnswersEveryEvent() {
        val edit = EngineEdit.Profile(sex = "male")
        val question = Question(HEIGHT, old, blank)
        val events = listOf(
            AboutYouEvent.Picked(edit), AboutYouEvent.Saved, AboutYouEvent.NotSaved("No."), AboutYouEvent.HeightOpened(question), AboutYouEvent.Closed, AboutYouEvent.Erased,
            AboutYouEvent.DismissTapped(words, seen), AboutYouEvent.Chosen(drinks), AboutYouEvent.Chosen(still),
        )
        val judging = AboutYouEffect.Ask(EntryEffect.Judge)
        val open = Height(question)
        val busy = Height(question.copy(turn = Turn(entry = Entry.Saving)))
        val asking = Asking(words, seen)
        val refused = Telling("No.", notSaved = true)
        val stays = Telling("It stays.", notSaved = false)
        val saving = Saving(asked = true) to AboutYouEffect.Save(EngineEdit.Alcohol("drinks"), seen)
        fun same(state: AboutYou, count: Int) = List(count) { state to null }
        val table = mapOf(
            Showing("No.") to listOf(Saving() to AboutYouEffect.Save(edit), Showing("No.") to null, Showing("No.") to null, open to judging, Showing("No.") to null, Showing() to null, asking to null) + same(Showing("No."), 2),
            Saving() to listOf(Saving() to null, Showing() to null, Showing("No.") to null, Saving() to null, Saving() to null, Showing() to null) + same(Saving(), 3),
            Saving(true) to listOf(Saving(true) to null, Showing() to null, refused to null, Saving(true) to null, Saving(true) to null, Showing() to null) + same(Saving(true), 3),
            open to listOf(open to null, open to null, open to null, open to null, Showing() to null, Showing() to null) + same(open, 3),
            busy to listOf(busy to null, Showing() to null, busy to null, busy to null, busy to null, Showing() to null) + same(busy, 3),
            asking to same(asking, 4) + listOf(Showing() to null, Showing() to null, asking to null, saving, stays to null),
            stays to same(stays, 4) + listOf(Showing() to null, Showing() to null) + same(stays, 3),
        )
        for ((state, row) in table) {
            assertEquals("$state", events.size, row.size)
            events.zip(row).forEach { (event, next) -> assertEquals("$state on $event", next, transition(state, event)) }
        }
        val answered = transition(open, AboutYouEvent.Asked(EntryEvent.Answered(0, good)))
        assertEquals(Height(question.copy(turn = Turn(entry = Entry.Judged(good)))) to null, answered)
    }

    @Test
    fun anAnswerTheAppDoesNotKnowIsNotOffered() {
        assertEquals(listOf(drinks, still), words.offered)
        assertEquals("Dismiss", words.opensWith)
        assertEquals("nothing left to ask", null, words.copy(choices = words.choices?.takeLast(1)).opensWith)
        val options = listOf("none", "drinks", "sometimes").map { FormOption(it, it.uppercase()) }
        assertEquals(mapOf(null to "Not answered", "none" to "NONE", "drinks" to "DRINKS"), AlcoholAnswers("Not answered", options).offered)
    }

    @Test
    fun anAnswerIsNeverPrinted() {
        val edit = EngineEdit.Alcohol("drinks")
        val printed = listOf(AboutYouEvent.Picked(edit), AboutYouEvent.Chosen(drinks), AboutYouEvent.DismissTapped(words, seen), AboutYouEffect.Save(edit), Asking(words, seen), Telling("It stays.", false))
        for (text in printed.map { "$it" }) assertFalse(text, listOf("drink", "Do you", "stays").any { it in text })
    }
}
