package com.drstanfield.healthroadmap.screenings

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.FormGroup
import com.drstanfield.healthroadmap.bridge.FormOption
import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.bridge.ScreeningPage
import com.drstanfield.healthroadmap.bridge.ScreeningSeen
import com.drstanfield.healthroadmap.bridge.SheetChoices
import com.drstanfield.healthroadmap.bridge.SheetTest
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Line
import com.drstanfield.healthroadmap.health.Part
import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.health.plain
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Answered
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Closed
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Confirmed
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Erased
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.FieldOpened
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.PickLanded
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Picked
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Redrawn
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.RemoveTapped
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.TestOpened
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent.Tested
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** US-83 AC5. What a person does on a screening's page, one state at a time. */
class ScreeningsTest {
    private val about = ScreeningSeen("fit_annual", "2026-05", "abnormal")
    private val seen = OpenRecord("{}", emptyHealth(), emptyMap()).seen
    private val field = OpenField("colorectal", FormField.Month("colorectal_followup_date", "When", "2027-01", "future"), listOf("2027-01", "2027-02"), about, seen)
    private val pick = Pick(EngineEdit.Screening("colorectal_followup_status", "scheduled", about), seen)
    private val laterPick = Pick(pick.edit, seen)
    private val choices = SheetChoices(listOf(FormOption("fit_annual", "FIT"), FormOption("other", "Other")), listOf(FormOption("normal", "Normal")), "Result")
    private val adding = OpenTest("colorectal", "Method", choices, listOf("2026-12", "2026-11"), null, seen)
    private val editing = OpenTest("colorectal", "Method", choices, listOf("2026-12"), SheetTest(null, "fit_annual", "2026-05", "abnormal"), seen)

    private val idle = Screenings.Idle()
    private val saving = Screenings.Saving(pick)
    private val question = field.asks()
    private val asking = Screenings.Asking(question)
    private val judged = Screenings.Asking(question.copy(turn = Turn(0, Entry.Judged(Verdict(null, true, null)))))
    private val answering = Screenings.Asking(question.copy(turn = Turn(1, Entry.Saving)))
    private val testing = Screenings.Testing(editing, editing.start())
    private val savingTest = Screenings.Testing(editing, TestEntry(Step.Saving, editing.start().draft))
    private val removing = Screenings.Removing(editing, editing.start())

    private fun page(id: String, about: ScreeningSeen?) = Health(
        emptyHealth().screen,
        listOf(Line(Content.Screening(
            HealthLayoutLine.Screening(id, "Title", suggestions = emptyList(), page = ScreeningPage(null, emptyList(), emptyList(), emptyList(), emptyList(), null, false, null, about, null)), FormGroup(id, "Title", emptyList(), emptyList()), emptyList(), null,
        ), null, Part.WHOLE)),
    )

    private val same = page("colorectal", about)
    private val other = page("colorectal", about.copy(date = "2026-11", result = ""))

    @Test
    fun everyStateAnswersWhatCanReachIt() {
        val removed = editing.start().on(TestEvent.Remove)
        val table = listOf(
            Triple(idle, Picked(pick), saving to ScreeningsEffect.Save(pick)),
            Triple(idle, FieldOpened(field), asking to ScreeningsEffect.Ask(EntryEffect.Judge, question)),
            Triple(idle, TestOpened(editing), testing to null),
            Triple(idle, TestOpened(adding), Screenings.Testing(adding, TestEntry(Step.At(Asked.METHOD), TestDraft("", "2026-12", ""))) to null),
            Triple(Screenings.Idle("No."), Closed, idle to null),
            Triple(idle, PickLanded(pick, "No."), idle to null),
            Triple(idle, Answered(field, EntryEvent.Saved(null)), idle to null),
            Triple(idle, Tested(editing, TestEvent.Saved("No.")), idle to null),
            Triple(saving, Picked(laterPick), saving to null),
            Triple(saving, TestOpened(editing), saving to null),
            Triple(saving, FieldOpened(field), saving to null),
            Triple(saving, PickLanded(laterPick, null), saving to null),
            Triple(saving, PickLanded(pick, null), idle to null),
            Triple(saving, PickLanded(pick, "No."), Screenings.Idle("No.") to null),
            Triple(asking, Closed, idle to null),
            Triple(asking, Picked(pick), asking to null),
            Triple(asking, Redrawn(same), asking to null),
            Triple(asking, Redrawn(other), idle to null),
            Triple(asking, Redrawn(page("breast", about)), idle to null),
            Triple(judged, Answered(field, EntryEvent.Continued(0)), answering to ScreeningsEffect.Ask(EntryEffect.SaveAnswer, answering.question)),
            Triple(judged, Answered(OpenField("colorectal", field.field, field.offered, about, seen), EntryEvent.Continued(0)), judged to null),
            Triple(judged, Answered(field, FieldEvent.Cleared), answering to ScreeningsEffect.Ask(EntryEffect.SaveAnswer, answering.question.copy(text = ""))),
            Triple(answering, Closed, answering to null),
            Triple(answering, Redrawn(other), answering to null),
            Triple(answering, Answered(field, EntryEvent.Continued(0)), answering to null),
            Triple(answering, Answered(field, EntryEvent.Saved(null)), idle to null),
            Triple(answering, Answered(field, EntryEvent.Failed("No.", OpenRecord("{}", other, emptyMap()))), Screenings.Idle("No.") to null),
            Triple(testing, Closed, idle to null),
            Triple(testing, RemoveTapped, removing to null),
            Triple(testing, Redrawn(other), testing to null),
            Triple(testing, Tested(editing, TestEvent.Save), savingTest to ScreeningsEffect.SaveTest(editing, savingTest.entry.draft)),
            Triple(testing, Tested(adding, TestEvent.Save), testing to null),
            Triple(Screenings.Testing(adding, adding.start()), RemoveTapped, Screenings.Testing(adding, adding.start()) to null),
            Triple(savingTest, Tested(editing, TestEvent.Save), savingTest to null),
            Triple(savingTest, Closed, savingTest to null),
            Triple(savingTest, RemoveTapped, savingTest to null),
            Triple(savingTest, Tested(editing, TestEvent.Saved(null)), idle to null),
            Triple(savingTest, Tested(editing, TestEvent.Saved("No.")), Screenings.Testing(editing, editing.start().copy(message = "No.")) to null),
            Triple(removing, Closed, testing to null),
            Triple(removing, Confirmed, Screenings.Testing(editing, removed) to ScreeningsEffect.RemoveTest(editing)),
            Triple(testing, Confirmed, testing to null),
        )
        for ((index, row) in table.withIndex()) {
            val (state, event, next) = row
            assertEquals("row $index, ${state::class.simpleName} on ${event::class.simpleName}", next, transition(state, event))
        }
        for (state in listOf(Screenings.Idle("No."), saving, asking, answering, testing, savingTest, removing)) assertEquals(idle to null, transition(state, Erased))
    }

    /** The question stays, with what was picked, when its own test is still there. */
    @Test
    fun aRefusedAnswerKeepsWhatWasPicked() {
        val (next, effect) = transition(answering, Answered(field, EntryEvent.Failed("No.", OpenRecord("{}", same, emptyMap()))))
        val open = (next as Screenings.Asking).question
        assertEquals(listOf("2027-01", "No.", false), listOf(open.text, open.turn.words, open.turn.busy))
        assertEquals(ScreeningsEffect.Ask(EntryEffect.Judge, open), effect)
    }

    @Test
    fun clearingSavesAtOnceAndAnUnchangedPickAsksNothing() {
        assertEquals(question to null, question.on(FieldEvent.TextChanged("2027-01")))
        assertEquals(answering.question to EntryEffect.SaveAnswer, question.on(FieldEvent.Cleared))
        assertEquals(answering.question to null, answering.question.on(FieldEvent.Cleared))
    }

    @Test
    fun eachEditNamesTheTestItIsFor() {
        assertEquals(EngineEdit.Screening("colorectal_followup_date", "2027-02", about), field.edit("2027-02"))
        val draft = TestDraft("other", "2026-04", "normal")
        assertEquals(EngineEdit.ScreeningTest("colorectal", "other", "2026-04", "normal"), adding.edit(draft))
        assertEquals(EngineEdit.ScreeningTestCorrect(null, "colorectal", "other", "2026-04", "normal"), editing.edit(draft))
    }

    @Test
    fun aNumberIsWrittenAsThePhoneWritesIt() {
        assertEquals(listOf("30", "22.5", "0.5", "100"), listOf(30.0, 22.5, 0.5, 100.0).map { it.plain() })
    }

    @Test
    fun nothingPrintsAnAnswer() {
        val things = listOf(saving, asking, answering, testing, savingTest, removing, question, Picked(pick), PickLanded(pick, "No fit_annual"), TestOpened(editing), Tested(editing, TestEvent.MethodPicked("fit_annual")),
            Answered(field, FieldEvent.TextChanged("2027-02")), Redrawn(same), ScreeningsEffect.Save(pick), ScreeningsEffect.SaveTest(editing, editing.start().draft), editing.start().draft, ScreeningsEffect.Ask(EntryEffect.Judge, question))
        for (thing in things) assertFalse("$thing", listOf("fit_annual", "2026", "2027", "colorectal").any { it in thing.toString() })
    }
}
