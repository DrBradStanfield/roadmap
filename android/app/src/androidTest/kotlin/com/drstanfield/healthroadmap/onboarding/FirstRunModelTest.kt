package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.BIRTH
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.SEX
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.engine.Place
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.rows
import com.drstanfield.healthroadmap.record.seenIt
import com.drstanfield.healthroadmap.record.valueOn
import java.time.LocalDate
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. The first run over the real engine, store and file. */
class FirstRunModelTest {
    private val run = FirstRunStage("first-run-model")
    private val today get() = LocalDate.now().toString()

    @After
    fun leave() {
        Place.HOME.moveIn()
        run.stage.clear()
    }

    private fun begin(judge: Judge? = null) = run.open(judge).also { run.start() }

    private val text get() = run.stage.record.readText()

    private fun finish() {
        begin()
        run.answerThrough(WEIGHT)
        assertEquals(FirstRun.Done, run.model.state)
    }

    private fun waitsForFirstQuestion() = waitUntil("the first question returns") {
        (run.model.state as? FirstRun.Asking)?.question?.step == SEX
    }

    private suspend fun eraseElsewhere() {
        val seen = run.store.opened().seen
        assertEquals(Erase.Finished(EraseOutcome.Deleted), run.stage.store().erases())
        val units = if (seen.units == "si") "conventional" else "si"
        assertTrue(run.store.save(EngineEdit.Units(units), seen) is SaveResult.Refused)
    }

    @Test fun anEraseElsewhereRestartsTheFinishedRunUS83AC8() = runBlocking {
        finish()
        eraseElsewhere()
        waitsForFirstQuestion()
    }

    @Test fun anEraseElsewhereWaitsForAnOpenFailureUS83AC8() = runBlocking {
        finish()
        run.stage.disk.isFull = true
        assertEquals(Erase.Finished(EraseOutcome.NotSaved), run.store.erases())
        run.stage.disk.isFull = false
        eraseElsewhere()
        waitForDismissal()
    }

    private fun waitForDismissal() {
        waitUntil("the result is still open") { run.model.state == FirstRun.WaitingForIdle }
        run.store.seenIt()
        waitsForFirstQuestion()
    }

    @Test fun dismissalWaitsForTheRecordToReopenUS54AC7() = runBlocking {
        finish()
        assertEquals(Erase.Finished(EraseOutcome.Deleted), run.store.erases())
        waitUntil("the result is open") { run.model.state == FirstRun.WaitingForIdle }
        val seen = run.store.opened().seen
        run.stage.disk.readFails = true
        run.store.save(EngineEdit.Units(if (seen.units == "si") "conventional" else "si"), seen)
        assertTrue(run.store.state.value is StoreState.Closed)
        run.store.seenIt()
        waitUntil("dismissed") { run.model.state != FirstRun.WaitingForIdle }
        assertEquals(FirstRun.Deciding, onMain { run.model.state })
        run.stage.disk.readFails = false
        run.store.resume()
        waitsForFirstQuestion()
    }

    @Test fun anEraseHereWaitsForDismissalUS83AC8() = runBlocking {
        finish()
        assertEquals(Erase.Finished(EraseOutcome.Deleted), run.store.erases())
        waitForDismissal()
    }

    @Test fun anUnconfirmedReplacementAlsoRestartsTheFinishedRunUS83AC8() = runBlocking {
        finish()
        run.stage.disk.throwsAfterRecord = true
        assertEquals(Erase.Finished(EraseOutcome.NotConfirmed), run.store.erases())
        run.stage.disk.throwsAfterRecord = false
        waitForDismissal()
    }

    @Test
    fun aStoppedFirstRunResumesAtTheNextQuestionAndEndsOnce() {
        assertEquals(FirstRun.Welcome(), run.open().state)
        assertFalse(run.mark.exists())
        run.start()
        assertTrue(run.mark.exists())
        for ((step, next) in listOf(SEX to BIRTH, BIRTH to HEIGHT, HEIGHT to WEIGHT)) {
            assertEquals(step, run.open().question.step)
            run.model.answer(step)
            assertEquals(next, run.model.question.step)
        }
        assertEquals(listOf("male", "1985", "3", "178"), listOf("sex", "birthYear", "birthMonth", "height").map { key -> run.saved(key) ?: run.saved("${key}Cm") }.map { it?.removeSuffix(".0") })
        run.open()
        run.model.answer(WEIGHT)
        assertEquals(FirstRun.Done, run.model.state)
        assertFalse(run.mark.exists())
        assertEquals(81.5, valueOn(text, "weight", today))
        assertEquals(FirstRun.Done, run.open().state)
    }

    @Test
    fun aStopAfterTheLastSaveAsksNothingAgain() {
        begin()
        run.answerThrough(WEIGHT)
        run.mark.writeText("")
        assertEquals(FirstRun.Done, run.open().state)
        assertFalse(run.mark.exists())
    }

    @Test
    fun aStopBeforeTheRecordIsMadeShowsTheWelcomeAgain() {
        run.mark.writeText("")
        assertEquals(FirstRun.Welcome(), run.open().state)
    }

    @Test
    fun aRecordWithNoMarkIsNotAsked() {
        run.stage.record.writeText(StoreStage.sample)
        assertEquals(FirstRun.Done, run.open().state)
    }

    @Test
    fun backShowsEachSavedAnswerAndContinueWritesNothingNew() {
        begin()
        run.answerThrough(HEIGHT)
        for (step in listOf(WEIGHT, HEIGHT, BIRTH)) run.model.tell(FirstRunEvent.BackTapped(step))
        assertEquals("male", run.model.question.draft.sex)
        run.open()
        for (step in listOf(WEIGHT, HEIGHT, BIRTH)) run.model.tell(FirstRunEvent.BackTapped(step))
        val before = text
        run.model.ask(QuestionEvent.SexChosen("male"))
        assertEquals(Birth(1985, 3), run.model.question.draft.birth)
        run.model.goOn()
        assertTrue(run.model.question.typed.run { box.text == "178" || box.feet == "5" && box.inches == "10" })
        run.model.goOn()
        assertEquals(WEIGHT, run.model.question.step)
        assertEquals(before, text)
    }

    @Test
    fun aSecondTapDoesNothing() {
        run.open()
        onMain { repeat(2) { run.model.send(FirstRunEvent.StartTapped) } }
        run.model.rests()
        assertEquals(1, run.stage.disk.recordsWritten)
        run.model.answer(SEX)
        run.model.ask(QuestionEvent.BirthPicked(Birth(1985, 3)))
        val revision = run.model.question.revision
        onMain { repeat(2) { run.model.send(FirstRunEvent.Asked(EntryEvent.Continued(revision))) } }
        run.model.rests()
        run.model.ask(EntryEvent.Continued(revision))
        assertEquals(HEIGHT, run.model.question.step)
        assertEquals(3, run.stage.disk.recordsWritten)
    }

    @Test
    fun aLateAnswerNeverSavesTheNumberThatWasThereBefore() {
        val asked = mutableListOf<Pair<Question, CompletableDeferred<Verdict?>>>()
        var holding = false
        begin { question -> if (holding) CompletableDeferred<Verdict?>().also { asked += question to it }.await() else run.store.questions.judge(question) }
        run.answerThrough(HEIGHT)
        run.model.ask(QuestionEvent.UnitsTapped(WEIGHT, false))
        holding = true
        fun type(text: String) = onMain { run.model.send(FirstRunEvent.Asked(QuestionEvent.BoxChanged(WEIGHT, Box(false, text, "", "")))) }
        type("81.5")
        type("81..5")
        waitUntil("both are asked") { asked.size == 2 }
        val before = text
        for ((question, answer) in asked) {
            val judged = runBlocking { run.store.questions.judge(question) }
            assertEquals(question.typed.box.text == "81.5", judged?.canSave)
            onMain { answer.complete(judged) }
            onMain { run.model.send(FirstRunEvent.Asked(EntryEvent.Continued(question.revision))) }
        }
        run.model.rests()
        assertFalse(run.model.question.canContinue)
        assertEquals("81..5", run.model.question.typed.box.text)
        assertEquals(before, text)
    }

    /** A number typed before midnight and saved after it. */
    @Test
    fun anAnswerIsSavedOnTheDayItIsGiven() {
        var late = false
        val yesterday = LocalDate.now().minusDays(1).toString()
        begin { question -> run.store.questions.judge(question)?.let { if (late) it else it.copy(editJson = it.editJson?.replace(today, yesterday)) } }
        run.answerThrough(HEIGHT)
        run.model.type("180")
        assertTrue(yesterday in checkNotNull((run.model.question.entry as Entry.Judged).answer?.editJson))
        late = true
        run.model.goOn()
        assertEquals(FirstRun.Done, run.model.state)
        assertNotNull(valueOn(text, "weight", today))
    }

    @Test
    fun aRefusedNumberStaysWithTheEnginesWords() {
        begin()
        run.answerThrough(HEIGHT)
        run.model.ask(QuestionEvent.UnitsTapped(WEIGHT, false))
        run.model.type("999")
        run.model.goOn()
        val words = (run.model.question.entry as Entry.Judged).words
        assertTrue("$words", "Max" in words.orEmpty())
        assertEquals("999", run.model.question.typed.box.text)
        run.model.type("99")
        assertEquals(null, (run.model.question.entry as Entry.Judged).words)
        assertEquals(emptyList<Any>(), rows(text, "weight"))
    }

    @Test
    fun aSaveThatFailsKeepsTheAnswerAndSaysSo() {
        val disk = run.stage.disk
        for ((name, set) in listOf<Pair<String, (Boolean) -> Unit>>("full" to { disk.isFull = it }, "other" to { disk.throwsAfterRecord = it }, "not confirmed" to { disk.folderSyncFails = it })) {
            run.stage.clear()
            run.stage.folder.mkdirs()
            begin()
            run.answerThrough(HEIGHT)
            run.model.type("180")
            set(true)
            run.model.goOn()
            val question = run.model.question
            assertEquals(name, if (name == "not confirmed") SharedWords.NOT_CONFIRMED else SharedWords.NOT_SAVED, (question.entry as Entry.Judged).words)
            assertEquals(name, "180", question.typed.box.text)
            assertTrue(name, run.mark.exists() && question.canContinue)
            set(false)
            run.model.goOn()
            assertEquals(name, FirstRun.Done, run.model.state)
            assertEquals(name, 81.6, checkNotNull(valueOn(text, "weight", today)), 0.1)
            assertEquals(name, 1, rows(text, "weight").size)
        }
    }

    /** The record holds the answer, so going on again saves nothing new. It still waits for the disk. */
    @Test
    fun anAnswerTheRecordHoldsIsNotPassedUntilItIsConfirmed() {
        begin()
        run.stage.disk.folderSyncFails = true
        run.model.answer(SEX)
        assertEquals("male", run.saved("sex"))
        repeat(2) {
            assertEquals(SEX to SharedWords.NOT_CONFIRMED, run.model.question.run { step to (entry as Entry.Judged).words })
            run.model.goOn()
        }
        run.stage.disk.folderSyncFails = false
        run.model.goOn()
        assertEquals(BIRTH, run.model.question.step)
    }

    @Test
    fun theFirstRunStaysOpenUntilItsEndIsOnDisk() {
        begin()
        run.answerThrough(HEIGHT)
        run.stage.disk.otherWriter = { run.stage.disk.folderSyncFails = rows(text, "weight").isNotEmpty() }
        run.model.type("180")
        run.model.goOn()
        assertEquals(SharedWords.NOT_SAVED, (run.model.question.entry as Entry.Judged).words)
        run.stage.disk.otherWriter = {}
        run.stage.disk.folderSyncFails = false
        run.model.goOn()
        assertEquals(FirstRun.Done, run.model.state)
        assertEquals(1, rows(text, "weight").size)
    }

    @Test
    fun aFullPhoneStaysOnTheWelcomeAndSaysSo() {
        run.stage.disk.isFull = true
        begin()
        assertEquals(FirstRun.Welcome(SharedWords.NOT_SAVED), run.model.state)
        assertEquals("the mark comes before the record", true to false, run.mark.exists() to run.stage.record.exists())
        run.stage.disk.isFull = false
        run.start()
        assertEquals(SEX, run.model.question.step)
    }

    /** Another screen saved a weight while this one was asking for it. */
    @Test
    fun aDayThatHoldsAWeightIsReplacedOnlyWhenAsked() {
        begin()
        run.answerThrough(HEIGHT)
        val other = run.another()
        run.model.answer(WEIGHT)
        other.ask(QuestionEvent.UnitsTapped(WEIGHT, false))
        other.type("90")
        other.goOn()
        assertTrue(other.question.entry is Entry.Occupied)
        assertEquals(listOf(81.5), listOf(valueOn(text, "weight", today)))
        other.ask(EntryEvent.Declined)
        assertEquals("90", other.question.typed.box.text)
        assertEquals(1, rows(text, "weight").size)
        other.goOn()
        other.ask(EntryEvent.Replaced)
        assertEquals(FirstRun.Done, other.state)
        assertEquals(90.0, valueOn(text, "weight", today))
        assertEquals("the old one is kept as a mistake", 2, rows(text, "weight").size)
        assertTrue(rows(text, "weight").any { "correctsId" in it })
    }

    @Test
    fun aChildIsAskedTheSameAndGetsNoAdultPlan() {
        begin()
        run.model.answer(SEX)
        run.model.ask(QuestionEvent.BirthPicked(Birth(LocalDate.now().year - 12L, 1)))
        run.model.goOn()
        run.model.answer(HEIGHT)
        run.model.answer(WEIGHT)
        assertEquals(FirstRun.Done, run.model.state)
        val health = runBlocking { run.store.opened().health }
        assertNotNull(health.screen.layout)
        val cards = health.screen.plan.sections.orEmpty().flatMap { it.cards }.flatMap { it.suggestions }
        assertEquals("the engine's gate", listOf("adults-only"), cards.map { it.id })
    }

    @Test
    fun aWeightSavedFirstLeavesTheOtherQuestions() {
        begin()
        runBlocking { run.store.save(EngineEdit.Add("weight", 80.0, today), run.store.opened().seen) }
        assertEquals(SEX, run.open().question.step)
        assertTrue(run.mark.exists())
    }
}
