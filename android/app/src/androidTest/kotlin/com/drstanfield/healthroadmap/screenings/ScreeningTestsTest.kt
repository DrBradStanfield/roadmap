package com.drstanfield.healthroadmap.screenings

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.ScreeningSeen
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.ui.MAYBE_SAVED
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val FIT = "FIT test (annual)"
private const val COLONOSCOPY = "Colonoscopy (every 10 years)"

/** US-83 AC5. A screening's tests: added, corrected and removed, on the made-up record. */
class ScreeningTestsTest : ScreeningPages() {
    private val saveButton get() = stage.onNode(hasText("Save") and hasClickAction())

    private fun openLatest() {
        openScreening("colorectal")
        tap("Edit")
        waitFor("Edit test")
    }

    @Test
    fun aTestIsAddedAndStandsAsTheLatest() {
        show()
        openScreening("colorectal")
        val before = active()
        addTest(COLONOSCOPY, "2026", "March", "Normal")
        assertEquals(before, active().dropLast(1))
        assertEquals(listOf("colonoscopy_10yr", "2026-03", "normal"), active().last().said)
        assertEquals("colonoscopy_10yr" to "2026-03", answer("colorectalMethod") to answer("colorectalLastDate"))
        waitFor(COLONOSCOPY)
        waitFor("Sep 2025 · $FIT · Normal")
        assertEquals(1, files.disk.recordsWritten)
    }

    @Test
    fun aCorrectedMonthLeavesOneActiveRowAndMarksTheOldOneForGood() {
        show()
        val old = active().last()
        openLatest()
        tap("Sep 2025")
        pick("Year", "2026")
        assertEquals("the month stays in the new year where it can", "2026-09", (held.screenings.state as Screenings.Testing).entry.draft.month)
        pick("Month", "February")
        tap("Next")
        saveTest()
        assertEquals(listOf(Triple("2026-02", "active", old.id), Triple("2025-09", "entered-in-error", null)), rows.filter { it.id == old.id || it.corrects == old.id }.map { Triple(it.date, it.status, it.corrects) }.reversed())
        assertEquals(3, active().size)
        assertEquals("2026-02" to "normal", answer("colorectalLastDate") to answer("colorectalResult"))
    }

    @Test
    fun aPastTestIsCorrectedAndTheLatestStays() {
        show()
        val old = active().first()
        openScreening("colorectal")
        // US-83 AC64
        val past = checkNotNull(content("colorectal").line.page).past.first()
        val action = stage.onNode(hasText(past.line.orEmpty()) and hasClickAction()).fetchSemanticsNode()
        assertEquals("Edits this test", action.config[androidx.compose.ui.semantics.SemanticsActions.OnClick].label)
        tap("Aug 2023 · $FIT · Normal")
        waitFor("Edit test")
        tap("Abnormal")
        saveTest()
        assertEquals("entered-in-error", rows.single { it.id == old.id }.status)
        assertEquals(listOf("fit_annual", "2023-08", "abnormal"), active().single { it.corrects == old.id }.said)
        assertEquals("2025-09" to "normal", answer("colorectalLastDate") to answer("colorectalResult"))
    }

    /** The month then holds one test, and both old rows are kept as mistakes. */
    @Test
    fun aTestMovedOntoAnotherTestsMonthTakesItsPlace() {
        show()
        openLatest()
        tap("Sep 2025")
        pick("Year", "2024")
        tap("Next")
        tap("Abnormal")
        saveTest()
        assertEquals(listOf("2024-09" to "abnormal"), active().filter { it.date.startsWith("2024") }.map { it.date to it.result })
        assertEquals(listOf("2024-09", "2025-09"), rows.filter { it.status == "entered-in-error" }.map { it.date }.sorted())
    }

    @Test
    fun aTestIsRemovedOnlyAfterYes() {
        show()
        val old = active().last()
        openLatest()
        val before = files.record.readText()
        tap("Remove this test")
        waitFor("Remove this test?")
        tapInDialog("Cancel")
        stage.waitForIdle()
        assertEquals(before, files.record.readText())
        waitFor("Edit test")
        tap("Remove this test")
        waitFor("Remove this test?")
        tapInDialog("Remove")
        rests()
        assertEquals("entered-in-error", rows.single { it.id == old.id }.status)
        assertEquals("the test before it stands", "2024-09", answer("colorectalLastDate"))
        assertEquals(Screenings.Idle(), held.screenings.state)
    }

    /** The form asks someone who never smoked for no scan, so none can be added. The ones they had are still theirs to put right. */
    @Test
    fun aTestTheFormNoLongerAsksAboutIsCorrectedAndRemoved() {
        show(person(answers = arrayOf("lungSmokingHistory" to "former_smoker", "lungPackYears" to "30")))
        save(EngineEdit.ScreeningTest("lung", "annual_ldct", "2024-06", "normal"), EngineEdit.ScreeningTest("lung", "annual_ldct", "2025-06", "normal"), EngineEdit.Screening("lung_smoking_history", "never_smoked", ScreeningSeen("annual_ldct", "2025-06", "normal")))
        openScreening("lung")
        waitFor("Jun 2024 · Normal")
        assertEquals(0, count(hasText("Add a test")) + count(hasText("Edit")))
        tap("Jun 2025 · Normal")
        waitFor("Edit test")
        tap("Abnormal")
        saveTest()
        assertEquals(listOf("2024-06" to "normal", "2025-06" to "abnormal"), active("lung").map { it.date to it.result })
        waitFor("Jun 2025 · Abnormal")
        assertEquals(0, count(hasText("Add a test")))
        repeat(2) {
            tap("Edit")
            waitFor("Edit test")
            tap("Remove this test")
            waitFor("Remove this test?")
            tapInDialog("Remove")
            rests()
        }
        assertEquals(emptyList<TestRow>(), active("lung"))
        assertEquals("never_smoked", answer("lungSmokingHistory"))
    }

    /** Answers with no test row of their own. The first correction makes one. */
    @Test
    fun aTestWithNoIdIsCorrectedAndRemovedAndRefusedOnceItHasChanged() {
        show(person(answers = arrayOf("colorectalMethod" to "fit_annual", "colorectalLastDate" to "2025-09", "colorectalResult" to "normal")))
        assertNull(content("colorectal").line.page?.latest?.id)
        openLatest()
        val stale = (held.screenings.state as Screenings.Testing).test
        tap("Abnormal")
        saveTest()
        assertEquals(listOf(listOf("fit_annual", "2025-09", "abnormal")), active().map { it.said })

        send(ScreeningsEvent.TestOpened(stale))
        send(ScreeningsEvent.Tested(stale, TestEvent.Save))
        rests()
        waitFor("There is no such test to change.")
        assertEquals(listOf("abnormal"), active().map { it.result })
        send(ScreeningsEvent.Closed)

        show(person(answers = arrayOf("colorectalMethod" to "fit_annual", "colorectalLastDate" to "2025-09", "colorectalResult" to "normal")))
        openLatest()
        tap("Remove this test")
        waitFor("Remove this test?")
        tapInDialog("Remove")
        rests()
        assertEquals(emptyList<TestRow>(), active())
        assertNull(answer("colorectalLastDate"))
    }

    @Test
    fun aTestChangedElsewhereIsRefusedAndTheDraftStays() {
        show()
        val id = active().last().id
        openLatest()
        save(EngineEdit.ScreeningTestCorrect(id, "colorectal", "fit_annual", "2025-08", "normal"))
        tap("Abnormal")
        saveTest()
        waitFor("There is no such test to change.")
        assertEquals("abnormal", (held.screenings.state as Screenings.Testing).entry.draft.result)
        assertEquals("2025-08" to "normal", active().last().run { date to result })
    }

    /** The old row is a mistake already, so the engine knows no test to correct. */
    @Test
    fun aCorrectionThatIsNotConfirmedSaysSoAndIsNotMadeTwice() {
        show()
        openLatest()
        tap("Abnormal")
        files.disk.folderSyncFails = true
        saveTest()
        waitFor(MAYBE_SAVED)
        files.disk.folderSyncFails = false
        val after = rows
        saveTest()
        waitFor("There is no such test to change.")
        assertEquals(after to "abnormal", rows to active().last().result)
    }

    @Test
    fun aTestThatIsNotConfirmedIsAddedOnce() {
        show(person())
        openScreening("colorectal")
        files.disk.folderSyncFails = true
        addTest(FIT, "2026", "February", "Normal")
        waitFor(MAYBE_SAVED)
        saveTest()
        waitFor(MAYBE_SAVED)
        files.disk.folderSyncFails = false
        saveTest()
        assertEquals(Screenings.Idle(), held.screenings.state)
        assertEquals(listOf("2026-02" to "active"), rows.map { it.date to it.status })
    }

    @Test
    fun aFullPhoneKeepsTheOldTestAndTheDraft() {
        show()
        openLatest()
        val before = files.record.readText()
        tap("Abnormal")
        files.disk.isFull = true
        saveTest()
        waitFor("That could not be saved.")
        assertEquals(before, files.record.readText())
        tap("Remove this test")
        waitFor("Remove this test?")
        tapInDialog("Remove")
        rests()
        waitFor("That could not be saved.")
        assertEquals(before, files.record.readText())
        files.disk.isFull = false
        saveTest()
        assertEquals("abnormal", active().last().result)
        assertEquals(Screenings.Idle(), held.screenings.state)
    }

    @Test
    fun aDoubleTapSavesOnceAndNothingElseWorksMeanwhile() {
        show()
        openLatest()
        tap("Abnormal")
        val test = (held.screenings.state as Screenings.Testing).test
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain { repeat(2) { held.screenings.send(ScreeningsEvent.Tested(test, TestEvent.Save)) } }
            send(ScreeningsEvent.Closed)
            stage.waitForIdle()
            for (words in listOf("Save", "Cancel", "Remove this test", "Normal")) stage.onNode(hasText(words) and hasClickAction()).assertIsNotEnabled()
            goBack()
            assertTrue(held.screenings.state is Screenings.Testing)
        } finally {
            go.countDown()
        }
        rests()
        assertEquals(1 to "abnormal", files.disk.recordsWritten to active().last().result)
        assertEquals(3, active().size)
    }

    @Test
    fun saveWaitsForAnAnswerToEveryStep() {
        show()
        openScreening("colorectal")
        tap("Add a test")
        waitFor(COLONOSCOPY)
        saveButton.assertIsNotEnabled()
        tap(COLONOSCOPY)
        waitFor("When was the test?")
        saveButton.assertIsNotEnabled()
        tap("Next")
        waitFor("Result")
        saveButton.assertIsNotEnabled()
        tap("Awaiting results")
        saveButton.assertIsEnabled()
        tapBar("Cancel")
        stage.waitForIdle()
        assertEquals(Screenings.Idle() to 0, held.screenings.state to files.disk.recordsWritten)
    }

    /** Also the question that asks before a test goes, and a tap that comes after. */
    @Test
    fun anEraseClosesTheTestAndItsQuestion() {
        for (asks in listOf(false, true)) {
            // An erase leaves a first run behind, whose tour would pull the list back from the row looked for.
            files.folder.listFiles()?.forEach { it.deleteRecursively() }
            show()
            openLatest()
            val test = (held.screenings.state as Screenings.Testing).test
            if (asks) {
                tap("Remove this test")
                waitFor("Remove this test?")
            }
            assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { store.erases() })
            waitUntil("the test goes") { held.screenings.state == Screenings.Idle() }
            waitFor("Your health record and reminders are deleted.")
            val after = files.record.readText()
            assertEquals(0, count(hasText("Edit test")) + count(hasText("Remove this test?")))
            send(ScreeningsEvent.Tested(test, TestEvent.Save))
            send(ScreeningsEvent.Confirmed)
            send(ScreeningsEvent.TestOpened(test))
            send(ScreeningsEvent.Tested(test, TestEvent.Save))
            rests()
            assertEquals(after, files.record.readText())
            assertTrue(OnFile(after).isEmpty)
            send(ScreeningsEvent.Closed)
        }
    }

    @Test
    fun everyStepIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            show(dark = true)
            openScreening("colorectal")
            stage.assertNothingIsCut()
            tap("Add a test")
            waitFor(COLONOSCOPY)
            stage.assertNothingIsCut()
            tap(COLONOSCOPY)
            waitFor("When was the test?")
            stage.assertNothingIsCut()
            tap("Next")
            waitFor("Result")
            tap("Normal")
            stage.assertNothingIsCut()
            tapBar("Cancel")
            tap("Edit")
            waitFor("Edit test")
            stage.assertNothingIsCut()
            tap("Remove this test")
            waitFor("Remove this test?")
            assertEquals("the sheet, and the question over it", 2, count(isDialog()))
            stage.assertNothingIsCut()
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }
}
