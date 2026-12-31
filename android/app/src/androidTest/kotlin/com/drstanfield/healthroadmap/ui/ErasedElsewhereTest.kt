package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.test.hasSetTextAction
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent
import com.drstanfield.healthroadmap.onboarding.FirstRunStage
import com.drstanfield.healthroadmap.onboarding.answer
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.question
import com.drstanfield.healthroadmap.onboarding.rests
import com.drstanfield.healthroadmap.onboarding.type
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.removesDamaged
import com.drstanfield.healthroadmap.screenings.OpenTest
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent
import com.drstanfield.healthroadmap.values.Shown
import com.drstanfield.healthroadmap.values.ValueEvent
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.values.ValuesEvent
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC8. An erase drops what any other activity holds of the record. */
class ErasedElsewhereTest : DeletePages() {
    /** Opens a measure page with a value typed over it, the height and a screening's test, as another activity may hold them. */
    private fun openEverything() {
        val row = runBlocking { store.opened() }.run { health.screen.myData.rows.first { it.metric == "weight" } to seen }
        val screening = runBlocking { store.opened() }.health.lines.firstNotNullOf { line -> (line.content as? Content.Screening)?.takeIf { it.line.id == "colorectal" } }
        val sheet = checkNotNull(screening.line.page)
        onMain {
            held.record.open(Page.Measure(row.first))
            held.values.send(ValuesEvent.Opened(Shown(row.first, null, row.second), LocalDate.now()))
            held.values.send(ValuesEvent.Asked(ValueEvent.TextChanged("81.5")))
            held.aboutYou.openHeight()
            held.record.open(Page.Screening(screening))
            held.screenings.send(ScreeningsEvent.TestOpened(OpenTest("colorectal", null, checkNotNull(sheet.tests), emptyList(), sheet.latest, row.second)))
        }
        waitUntil("the height is open") { held.aboutYou.state is AboutYou.Height && held.screenings.state is Screenings.Testing }
    }

    private fun assertNothingIsLeftOpen() {
        waitUntil("every page and draft goes") { held.record.state.value.pages.isEmpty() && held.values.state is Values.Idle && held.aboutYou.state is AboutYou.Showing && held.screenings.state == Screenings.Idle() }
        stage.waitForIdle()
        assertEquals("nothing typed is on screen", 0, count(hasSetTextAction()))
    }

    @Test
    fun aSecondActivityKeepsNoPageSheetOrDetail() {
        show()
        openEverything()
        files.disk.folderSyncFails = true
        assertEquals(Erase.Finished(EraseOutcome.NotConfirmed), runBlocking { store.erases() })
        files.disk.folderSyncFails = false
        assertNothingIsLeftOpen()
    }

    /** The new record then has the erase identity of the one that was open. */
    @Test
    fun aFileThatWentBadWhileItWasOpenLeavesNothingEither() {
        show()
        openEverything()
        files.record.writeText("{")
        files.disk.folderSyncFails = true
        assertTrue(runBlocking { store.erases() } is Erase.ConfirmingLocal)
        assertEquals(Erase.Finished(EraseOutcome.NotConfirmed), runBlocking { store.removesDamaged() })
        files.disk.folderSyncFails = false
        assertNothingIsLeftOpen()
    }

    /** The store reads the file again as it saves, and finds the record that took the place of its own. */
    @Test
    fun anEraseFromElsewhereLeavesNothingEither() {
        show()
        val before = runBlocking { store.opened() }
        openEverything()
        val other = files.store()
        assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { other.erases() })
        val saved = runBlocking { store.save(EngineEdit.Add("weight", 80.0, "2026-10-20"), before.seen) }
        assertTrue("$saved", saved is SaveResult.Refused)
        assertEquals(Erase.Idle, store.eraser.state.value)
        assertNothingIsLeftOpen()
        assertTrue(OnFile(files.record.readText()).isEmpty)
    }

    @Test
    fun aFirstRunInAnotherActivityLosesItsDraft() {
        val run = FirstRunStage("delete-first-run")
        try {
            run.open()
            run.start()
            run.answerThrough(OnboardingPlanPage.HEIGHT)
            run.model.type("180")
            assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { run.store.erases() })
            waitUntil("the questions start again") { (run.model.state as? FirstRun.Asking)?.question?.step == OnboardingPlanPage.SEX }
            run.model.rests()
            val draft = run.model.question.draft
            assertEquals(listOf(null, null, "", "", ""), listOf(draft.sex, draft.birth.year, draft.height.box.text, draft.height.box.feet, draft.weight.box.text))
            run.model.answer(OnboardingPlanPage.SEX)
            assertEquals("male", run.saved("sex"))
            onMain { run.model.send(FirstRunEvent.StartedOver) }
            assertEquals("an answer given since is not asked again", OnboardingPlanPage.BIRTH, run.model.question.step)
        } finally {
            run.stage.clear()
        }
    }
}
