package com.drstanfield.healthroadmap.screenings

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.LibraryReadingPiece
import com.drstanfield.healthroadmap.bridge.ScreeningSeen
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.health.show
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
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val abnormal = arrayOf("colorectalMethod" to "fit_annual", "colorectalLastDate" to "2026-05", "colorectalResult" to "abnormal", "colorectalFollowupStatus" to "scheduled")
private val smoker = arrayOf("lungSmokingHistory" to "former_smoker", "lungPackYears" to "30")

/** The answers that end a line of questions come first, with the one the engine no longer offers after "Completed". The one with a month still to come is last. */
private val ORDER = mapOf("not_yet_started" to 0, "never_smoked" to 0, "agreed_not_having" to 0, "scheduled" to 2)

/** US-83 AC5. The questions of a screening, on made-up records. */
class ScreeningQuestionsTest : ScreeningPages() {
    private fun question(screening: String, key: String) = checkNotNull(field(screening, key)) { "$screening asks no $key" }
    private fun label(screening: String, key: String) = question(screening, key).label
    private fun saved(screening: String, key: String) = question(screening, key).value

    private fun ask(screening: String, key: String, words: String) {
        pick(label(screening, key), words)
        stage.onNode(hasText(label(screening, key)) and hasText(words)).fetchSemanticsNode()
    }

    /** Each choice, month and number the engine asks for is saved and shown, and the questions the engine asks next come after it. */
    private fun walks(screening: String): Set<String> {
        openScreening(screening)
        val asked = mutableSetOf<String>()
        while (true) {
            val page = checkNotNull(content(screening).line.page)
            val key = (page.followup + page.asked).firstOrNull { it !in asked && it != "psa" }
            if (key == null) {
                val tests = page.tests
                if (tests == null || page.latest?.result != null) break
                save(EngineEdit.ScreeningTest(screening, tests.methods[0].value, "2026-10", if (screening == "dexa") "osteoporosis" else "abnormal"))
                rests()
                continue
            }
            asked += key
            when (val field = question(screening, key)) {
                is FormField.Choice -> for (option in field.options.filter { it.value.isNotEmpty() && it.disabled != true }.sortedBy { ORDER[it.value] ?: 1 }) {
                    if (saved(screening, key) != option.value) ask(screening, key, option.label)
                    assertEquals("$screening $key", option.value, saved(screening, key))
                }
                is FormField.Month -> {
                    tap(field.label)
                    waitFor("Year")
                    pick("Year", if (field.`when` == "future") "2028" else "2024")
                    pick("Month", "April")
                    tapInDialog("Save")
                    rests()
                    waitFor(if (field.`when` == "future") "Apr 2028" else "Apr 2024")
                }
                is FormField.Number -> {
                    tap(field.label)
                    stage.onNode(hasSetTextAction()).performTextReplacement("30")
                    rests()
                    tapInDialog("Save")
                    rests()
                    assertEquals("30", saved(screening, key))
                }
                is FormField.Measurement, is FormField.Unknown -> Unit
            }
            assertEquals("$screening after $key", Screenings.Idle(), held.screenings.state)
        }
        goBack()
        stage.waitForIdle()
        return asked
    }

    @Test
    fun everyQuestionOfAManSavesAndShows() {
        show(person())
        val asked = listOf("colorectal", "lung", "prostate", "dexa").flatMap(::walks)
        val months = listOf("colorectal", "lung", "dexa").flatMap { listOf("${it}_last_date", "${it}_followup_status", "${it}_followup_date") }
        assertEquals(emptyList<String>(), (months + listOf("colorectal_method", "lung_smoking_history", "lung_pack_years", "lung_screening", "prostate_discussion", "dexa_screening")) - asked.toSet())
    }

    @Test
    fun everyQuestionOfAWomanSavesAndShows() {
        show(person("female", 1966))
        val asked = listOf("breast", "cervical", "endometrial").flatMap(::walks)
        val months = listOf("breast", "cervical").flatMap { listOf("${it}_last_date", "${it}_followup_status", "${it}_followup_date") }
        assertEquals(emptyList<String>(), (months + listOf("breast_frequency", "cervical_method", "endometrial_discussion", "endometrial_abnormal_bleeding")) - asked.toSet())
    }

    /** The answer that comes next follows the one before it, and clearing the method clears its month and result. */
    @Test
    fun clearingAMethodClearsItsMonth() {
        show(person(answers = arrayOf("colorectalMethod" to "fit_annual")))
        openScreening("colorectal")
        val blank = (field("colorectal", "colorectal_method") as FormField.Choice).options.first { it.value.isEmpty() }.label
        assertTrue(field("colorectal", "colorectal_last_date") != null)
        ask("colorectal", "colorectal_method", blank)
        assertNull(field("colorectal", "colorectal_last_date"))
        assertEquals(listOf(null, null, null), listOf("Method", "LastDate", "Result").map { answer("colorectal$it") })
    }

    /** Rule 2: with a dated test on the page its three answers are words, and nothing there can change them but Edit. */
    @Test
    fun aDatedTestsOwnAnswersAreNotAsked() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        for (key in listOf("colorectal_method", "colorectal_last_date", "colorectal_result")) {
            assertEquals(key, 1, count(hasText(label("colorectal", key))))
            assertEquals(key, 0, count(hasText(label("colorectal", key)) and hasClickAction()))
        }
        ask("colorectal", "colorectal_followup_status", "Completed")
        assertEquals("fit_annual" to "2026-05", answer("colorectalMethod") to answer("colorectalLastDate"))
    }

    /** Rule 3. */
    @Test
    fun aFollowUpAnswerNamesItsTest() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        tap(label("colorectal", "colorectal_followup_date"))
        waitFor("Year")
        val open = (held.screenings.state as Screenings.Asking).question.open
        val test = ScreeningSeen("fit_annual", "2026-05", "abnormal")
        assertEquals(EngineEdit.Screening("colorectal_followup_date", "2027-01", test), open.edit("2027-01"))
        tapInDialog("Cancel")
        stage.waitForIdle()

        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            tap(label("colorectal", "colorectal_followup_status"))
            val choice = hasText("Completed") and hasClickAction() and hasAnyAncestor(isPopup())
            stage.waitUntil(20_000) { count(choice) > 0 }
            stage.onNode(choice).performClick()
            assertEquals(EngineEdit.Screening("colorectal_followup_status", "completed", test), (held.screenings.state as Screenings.Saving).pick.edit)
        } finally {
            go.countDown()
        }
        rests()
    }

    @Test
    fun aQuestionAndAMenuCloseWhenAnotherTestTakesThePage() {
        for (month in listOf(true, false)) {
            show(person(answers = abnormal))
            openScreening("colorectal")
            tap(label("colorectal", if (month) "colorectal_followup_date" else "colorectal_followup_status"))
            waitFor(if (month) "Year" else "Completed")
            // The screening's own sheet is one.
            assertTrue(count(isDialog()) + count(isPopup()) > 1)
            save(EngineEdit.ScreeningTest("colorectal", "fit_annual", "2026-11", "abnormal"))
            waitUntil("the question goes") { held.screenings.state == Screenings.Idle() }
            stage.waitUntil(20_000) { count(isDialog()) + count(isPopup()) == 1 }
            assertEquals("2026-11", answer("colorectalLastDate"))
        }
    }

    /** Agreeing not to have a follow-up is about one test only, so the engine refuses it when that test has changed. */
    @Test
    fun anAnswerAboutATestThatChangedIsRefused() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        val page = held.record.state.value.pages.last() as Page.Screening
        val field = checkNotNull(page.content.group.fields.find { it.key == "colorectal_followup_status" })
        val pick = Pick(EngineEdit.Screening(field.key, "agreed_not_having", page.content.line.page?.seen), checkNotNull(page.seen))
        save(EngineEdit.ScreeningTest("colorectal", "fit_annual", "2026-11", "abnormal"))
        val before = files.record.readText()
        send(ScreeningsEvent.Picked(pick))
        rests()
        assertEquals(before, files.record.readText())
        waitFor("Not saved")
        tapInDialog("OK")
        stage.waitForIdle()
        assertEquals(Screenings.Idle(), held.screenings.state)
    }

    /** Rule 4. */
    @Test
    fun anUntouchedMonthSavesNothing() {
        show(person(answers = arrayOf("colorectalMethod" to "fit_annual")))
        openScreening("colorectal")
        tap(label("colorectal", "colorectal_last_date"))
        waitFor("Year")
        val save = stage.onNode(hasText("Save") and hasClickAction() and hasAnyAncestor(isDialog()))
        rests()
        save.assertIsNotEnabled()
        pick("Year", "2025")
        save.assertIsNotEnabled()
        pick("Month", "May")
        save.assertIsEnabled()
        tapInDialog("Cancel")
        stage.waitForIdle()
        assertEquals(0, files.disk.recordsWritten)
    }

    /** A whole day, as an upload gives it. Saving it unchanged must not turn it into a refusal or another date. */
    @Test
    fun aDayFromAnUploadShowsWholeAndIsKept() {
        show(person(answers = abnormal + ("colorectalFollowupDate" to "2026-10-14")))
        openScreening("colorectal")
        tap(label("colorectal", "colorectal_followup_date"))
        waitFor("Clear this date")
        rests()
        assertEquals("2026-10-14", (held.screenings.state as Screenings.Asking).question.text)
        tapInDialog("Save")
        rests()
        assertEquals(Screenings.Idle(), held.screenings.state)
        assertEquals("2026-10-14", answer("colorectalFollowupDate"))
    }

    @Test
    fun aMonthBeforeTheListStaysOfferedAndCanBeKeptOrCleared() {
        val old = arrayOf("colorectalMethod" to "fit_annual", "colorectalLastDate" to "2026-05", "colorectalResult" to "abnormal", "colorectalFollowupStatus" to "scheduled", "colorectalFollowupDate" to "2026-10")
        show(person(answers = old))
        openScreening("colorectal")
        val question = label("colorectal", "colorectal_followup_date")
        tap(question)
        waitFor("Clear this date")
        rests()
        stage.onNode(hasText("Year") and hasText("2026") and hasAnyAncestor(isDialog())).fetchSemanticsNode()
        stage.onNode(hasText("Month") and hasText("October") and hasAnyAncestor(isDialog())).fetchSemanticsNode()
        tapInDialog("Save")
        rests()
        assertEquals("an unchanged month is not saved again", 0 to "2026-10", files.disk.recordsWritten to answer("colorectalFollowupDate"))
        tap(question)
        waitFor("Clear this date")
        rests()
        tapInDialog("Clear this date")
        rests()
        assertEquals(1 to null, files.disk.recordsWritten to answer("colorectalFollowupDate"))
        stage.onNode(hasText(question) and hasText("Add")).fetchSemanticsNode()
    }

    @Test
    fun aChoiceThatIsOffIsNotOffered() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        val group = content("colorectal").group
        val status = group.fields.first { it.key == "colorectal_followup_status" } as FormField.Choice
        val off = status.copy(options = status.options.map { if (it.value == "completed" || it.value == "scheduled") it.copy(disabled = true) else it })
        val shown = held.record.state.value as HealthState.Shown
        val page = shown.pages.last() as Page.Screening
        val changed = page.copy(content = page.content.copy(group = group.copy(fields = group.fields.map { if (it == status) off else it })))
        stage.show(HealthState.Shown(shown.health, listOf(changed)))
        val scheduled = status.options.first { it.value == "scheduled" }.label
        stage.onNode(hasText(status.label) and hasText(scheduled)).fetchSemanticsNode()
        tap(status.label)
        waitFor(status.options.last().label)
        for (option in status.options) {
            val offered = option.value != "completed" && option.value != "scheduled"
            assertEquals(option.value, if (offered) 1 else 0, count(hasText(option.label) and hasClickAction() and hasAnyAncestor(isPopup())))
        }
    }

    @Test
    fun aNumberIsReadAndRefusedByTheEngine() {
        show(person(answers = smoker))
        openScreening("lung")
        val question = label("lung", "lung_pack_years")
        tap(question)
        rests()
        val save = stage.onNode(hasText("Save") and hasClickAction() and hasAnyAncestor(isDialog()))
        save.assertIsNotEnabled()
        for ((typed, kept) in listOf("22,5" to "22.5", "20.0" to "20", "٣٠" to "30")) {
            stage.onNode(hasSetTextAction()).performTextReplacement(typed)
            rests()
            tapInDialog("Save")
            rests()
            assertEquals(typed, kept, saved("lung", "lung_pack_years"))
            tap(question)
            rests()
        }
        val before = files.record.readText()
        stage.onNode(hasSetTextAction()).performTextReplacement("9999")
        rests()
        tapInDialog("Save")
        rests()
        val open = (held.screenings.state as Screenings.Asking).question
        assertNotEquals(null, open.turn.words)
        waitFor(checkNotNull(open.turn.words))
        assertEquals("9999" to before, open.text to files.record.readText())
    }

    @Test
    fun aFullPhoneKeepsTheOldAnswerAndWhatWasPicked() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        val before = files.record.readText()
        files.disk.isFull = true
        pick(label("colorectal", "colorectal_followup_status"), "Completed")
        waitFor("That could not be saved.")
        tapInDialog("OK")
        stage.waitForIdle()
        tap(label("colorectal", "colorectal_followup_date"))
        waitFor("Year")
        pick("Year", "2027")
        pick("Month", "March")
        tapInDialog("Save")
        rests()
        waitFor("That could not be saved.")
        assertEquals(before, files.record.readText())
        assertEquals("2027-03", (held.screenings.state as Screenings.Asking).question.text)
        files.disk.isFull = false
        tapInDialog("Save")
        rests()
        assertEquals("scheduled" to "2027-03", answer("colorectalFollowupStatus") to answer("colorectalFollowupDate"))
    }

    @Test
    fun anAnswerThatIsNotConfirmedSaysSoUntilItIs() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        files.disk.folderSyncFails = true
        val written = List(2) {
            pick(label("colorectal", "colorectal_followup_status"), "Completed")
            waitFor(MAYBE_SAVED)
            tapInDialog("OK")
            stage.waitForIdle()
            files.record.readText()
        }
        assertEquals("picked again, it is no newer than it was", written.first(), written.last())
        tap(label("colorectal", "colorectal_followup_date"))
        waitFor("Year")
        pick("Year", "2026")
        pick("Month", "June")
        repeat(2) {
            tapInDialog("Save")
            rests()
            waitFor(MAYBE_SAVED)
        }
        files.disk.folderSyncFails = false
        tapInDialog("Save")
        rests()
        assertEquals(Screenings.Idle(), held.screenings.state)
        assertEquals("completed" to "2026-06", answer("colorectalFollowupStatus") to answer("colorectalFollowupDate"))
        val before = files.disk.recordsWritten
        pick(label("colorectal", "colorectal_followup_status"), "Completed")
        assertEquals("a saved answer picked again writes nothing", Screenings.Idle() to before, held.screenings.state to files.disk.recordsWritten)
    }

    @Test
    fun aDateThatCouldNotBeClearedStaysPickedAndSaveKeepsIt() {
        show(person(answers = abnormal + ("colorectalFollowupDate" to "2027-01")))
        openScreening("colorectal")
        tap(label("colorectal", "colorectal_followup_date"))
        waitFor("Clear this date")
        rests()
        files.disk.isFull = true
        tapInDialog("Clear this date")
        rests()
        waitFor("That could not be saved.")
        stage.onNode(hasText("Year") and hasText("2027") and hasAnyAncestor(isDialog())).fetchSemanticsNode()
        stage.onNode(hasText("Month") and hasText("January") and hasAnyAncestor(isDialog())).fetchSemanticsNode()
        files.disk.isFull = false
        tapInDialog("Save")
        rests()
        assertEquals(Screenings.Idle() to "2027-01", held.screenings.state to answer("colorectalFollowupDate"))
    }

    @Test
    fun aSecondTapSavesNothingMoreAndALateAnswerTouchesNothing() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        val page = held.record.state.value.pages.last() as Page.Screening
        val about = page.content.line.page?.seen
        fun pick(value: String) = Pick(EngineEdit.Screening("colorectal_followup_status", value, about), checkNotNull(page.seen))
        val first = pick("completed")
        val status = hasText(label("colorectal", "colorectal_followup_status")) and hasClickAction()
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain {
                held.screenings.send(ScreeningsEvent.Picked(first))
                held.screenings.send(ScreeningsEvent.Picked(pick("not_organized")))
            }
            stage.waitForIdle()
            stage.onNode(status).assertIsNotEnabled()
        } finally {
            go.countDown()
        }
        rests()
        assertEquals("completed" to 1, answer("colorectalFollowupStatus") to files.disk.recordsWritten)
        send(ScreeningsEvent.PickLanded(first, "late"))
        assertEquals(Screenings.Idle(), held.screenings.state)
    }

    @Test
    fun anEraseClosesTheQuestionAndALateAnswerSavesNothing() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        tap(label("colorectal", "colorectal_followup_date"))
        waitFor("Year")
        rests()
        val open = (held.screenings.state as Screenings.Asking).question.open
        assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { store.erases() })
        waitUntil("the question goes") { held.screenings.state == Screenings.Idle() }
        waitFor("Your health record and reminders are deleted.")
        val after = files.record.readText()
        send(ScreeningsEvent.Answered(open, FieldEvent.Cleared))
        send(ScreeningsEvent.FieldOpened(open))
        send(ScreeningsEvent.Answered(open, FieldEvent.TextChanged("2027-02")))
        rests()
        send(ScreeningsEvent.Answered(open, EntryEvent.Continued((held.screenings.state as? Screenings.Asking)?.question?.turn?.revision ?: 1)))
        rests()
        assertEquals(after, files.record.readText())
        assertTrue(OnFile(after).isEmpty)
    }

    @Test
    fun aPsaRowOpensItsOwnPageWithNoneSaved() {
        show(person(answers = arrayOf("prostateDiscussion" to "will_screen")))
        openScreening("prostate")
        val row = checkNotNull(content("prostate").measure)
        stage.onNode(hasText(row.label) and hasClickAction()).fetchSemanticsNode()
        tap(row.label)
        waitUntil("the page opens") { held.record.state.value.pages.lastOrNull() is Page.Measure }
        assertEquals("psa", (held.record.state.value.pages.last() as Page.Measure).row.metric)
        stage.waitUntil(20_000) { count(hasContentDescription("Add Data")) > 0 }
    }

    @Test
    fun theGuideAsksItsQuestionAndGivesTheViewForThisPerson() {
        show()
        openScreening("colorectal")
        tap("When should I be screened for colorectal cancer?")
        val view = (held.record.state.value as HealthState.Shown).health.screen.plan.screeningViews.orEmpty().single { it.screening == "colorectal" }
        waitUntil("the guide is read") { (held.record.state.value.pages.last() as? Page.Guide)?.read is Load.Shown }
        val read = ((held.record.state.value.pages.last() as Page.Guide).read as Load.Shown).value
        val shown = read.reading.sections.flatMap { it.pieces }.filterIsInstance<LibraryReadingPiece.View>()
        assertEquals(listOf(view.paragraphs), shown.map { it.paragraphs })
    }

    @Test
    fun aMonthQuestionIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            show(person(answers = abnormal))
            openScreening("colorectal")
            stage.assertNothingIsCut()
            tap(label("colorectal", "colorectal_followup_date"))
            waitFor("Year")
            pick("Year", "2027")
            stage.assertNothingIsCut()
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }
}
