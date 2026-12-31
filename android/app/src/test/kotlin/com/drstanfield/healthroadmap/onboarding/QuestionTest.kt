package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.BIRTH
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.SEX
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent.Answered
import com.drstanfield.healthroadmap.entry.EntryEvent.Continued
import com.drstanfield.healthroadmap.entry.EntryEvent.Declined
import com.drstanfield.healthroadmap.entry.EntryEvent.Failed
import com.drstanfield.healthroadmap.entry.EntryEvent.Replaced
import com.drstanfield.healthroadmap.entry.EntryEvent.Saved
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.onboarding.QuestionEvent.BirthPicked
import com.drstanfield.healthroadmap.onboarding.QuestionEvent.BoxChanged
import com.drstanfield.healthroadmap.onboarding.QuestionEvent.SexChosen
import com.drstanfield.healthroadmap.onboarding.QuestionEvent.UnitsSwitched
import com.drstanfield.healthroadmap.onboarding.QuestionEvent.UnitsTapped
import com.drstanfield.healthroadmap.record.OpenRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

internal val old = OpenRecord("old record", emptyHealth(), emptyMap())
internal val new = OpenRecord("new record", emptyHealth(), emptyMap())
internal val blank = Draft(null, Birth(null, null), Typed(Box.empty(false)), Typed(Box.empty(false)))
internal val good = Verdict(null, true, """{"kind":"add","metric":"weight","value":80.0,"day":"2026-10-20"}""")
internal val bad = Verdict("Is that a comma?", false, null)

/** US-83 AC5. */
class QuestionTest {
    private val eighty = Box(false, "80", "", "")
    private val correct = EngineEdit.Correct("row", 80.0)
    private val typed = blank.copy(weight = Typed(eighty, edited = true))
    private val waiting = Question(WEIGHT, old, blank, Turn(5))
    private val judged = waiting.at(Entry.Judged(good))
    private val refused = waiting.at(Entry.Judged(bad))
    private val saving = waiting.at(Entry.Saving)
    private val occupied = waiting.at(Entry.Occupied(correct))

    private val events = listOf(
        SexChosen("male"), BirthPicked(Birth(1990, 2)), BoxChanged(WEIGHT, eighty), BoxChanged(HEIGHT, eighty), BoxChanged(WEIGHT, Box.empty(false)),
        UnitsTapped(WEIGHT, true), UnitsTapped(HEIGHT, true), UnitsSwitched(5, typed.weight), UnitsSwitched(4, typed.weight),
        Answered(5, good), Answered(4, good), Continued(5), Continued(4), Replaced, Declined, Saved(new), Failed("No.", new), Failed("No.", new, correct),
    )

    private fun Question.next(draft: Draft = this.draft, entry: Entry = Entry.Waiting()) = copy(draft = draft, turn = Turn(6, entry))
    private fun Question.at(entry: Entry) = copy(turn = turn.copy(entry = entry))

    @Test
    fun everyEntryAnswersEveryEvent() {
        fun open(from: Question, answered: Question, continued: Pair<Question, EntryEffect?>) = listOf(
            from to null, from to null, from.next(typed) to EntryEffect.Judge, from to null, from to null,
            from.next() to EntryEffect.SwitchUnits("conventional"), from to null, from.next(typed) to EntryEffect.Judge, from to null,
            answered to null, from to null, continued, from to null, from to null, from to null, from to null, from to null, from to null,
        )
        val table = mapOf(
            waiting to open(waiting, judged, waiting to null),
            judged to open(judged, judged, judged.next(entry = Entry.Saving) to EntryEffect.SaveAnswer),
            refused to open(refused, refused, refused to null),
            saving to List(events.size - 2) { saving to null } +
                (saving.next(entry = Entry.Waiting("No.")).copy(record = new) to EntryEffect.Judge) + (occupied.copy(record = new) to null),
            occupied to events.map {
                when (it) {
                    Replaced -> occupied.next(entry = Entry.Saving) to EntryEffect.Replace(correct)
                    Declined -> occupied.next() to EntryEffect.Judge
                    else -> occupied to null
                }
            },
        )
        for ((state, row) in table) {
            assertEquals(events.size, row.size)
            events.zip(row).forEach { (event, next) -> assertEquals("${state.entry::class.simpleName} on $event", next, state.on(event)) }
        }
    }

    @Test
    fun aTapOnASexIsSavedAndAPickedBirthIsJudged() {
        val sex = Question(SEX, old, blank)
        val chosen = sex.on(SexChosen("male"))
        assertEquals("male" to Entry.Saving, chosen.first.run { draft.sex to entry })
        assertEquals(EntryEffect.SaveAnswer, chosen.second)
        assertEquals("a second tap", chosen.first to null, chosen.first.on(SexChosen("female")))
        val birth = Question(BIRTH, old, blank).on(BirthPicked(Birth(1990, 2)))
        assertEquals(Birth(1990, 2), birth.first.draft.birth)
        assertEquals(EntryEffect.Judge, birth.second)
    }

    @Test
    fun anAnswerForAnOlderDraftNeverTurnsContinueOn() {
        val first = waiting.on(BoxChanged(WEIGHT, eighty)).first
        val ready = first.on(Answered(first.revision, good)).first
        val second = ready.on(BoxChanged(WEIGHT, eighty.copy(text = "80,,"))).first
        assertFalse("the prepared edit is dropped at once", second.canContinue)
        assertEquals(second to null, second.on(Answered(first.revision, good)))
        assertEquals(second to null, second.on(Continued(first.revision)))
        assertEquals("80,,", second.on(Answered(second.revision, bad)).first.typed.box.text)
    }

    @Test
    fun aFailedSaveKeepsTheAnswerAndItsWordsUntilTheNextChange() {
        val failed = saving.copy(draft = typed).on(Failed("No.", new)).first
        assertEquals(typed, failed.draft)
        val again = failed.on(Answered(failed.revision, good)).first
        assertEquals(Entry.Judged(good, "No."), again.entry)
        assertEquals(Entry.Waiting(null), again.on(BoxChanged(WEIGHT, eighty.copy(text = "81"))).first.entry)
    }

    @Test
    fun noQuestionPrintsItsAnswers() {
        for (state in listOf(judged.copy(draft = typed), occupied)) assertEquals("Question", state.toString())
    }
}
