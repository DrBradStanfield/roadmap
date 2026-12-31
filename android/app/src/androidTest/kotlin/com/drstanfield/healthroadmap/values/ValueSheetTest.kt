package com.drstanfield.healthroadmap.values

import android.os.Bundle
import android.view.WindowInsets
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.bytesOf
import com.drstanfield.healthroadmap.health.composeKeeps
import com.drstanfield.healthroadmap.health.empty
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.ValueControls
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC5. A test's page and its sheet as they are tapped and typed, in the app's own window. */
class ValueSheetTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    private val run = ValuesStage("value-sheet")
    private val box = hasSetTextAction()

    @After
    fun leave() {
        run.stage.clear()
    }

    /** The app's screens over the test's own record. */
    private fun show(record: String = StoreStage.sample, fontScale: Float = 1f, dark: Boolean = false) {
        run.open(record)
        stage.activityRule.scenario.onActivity { activity ->
            val model = RecordModel(activity.application, run.store)
            activity.setContent {
                val state by model.state.collectAsState()
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                    RoadmapTheme(dark) {
                        RoadmapApp(state, model.tints, ValueControls(run.model.state, model.words, run.model::send), model::open, SaveableStateRegistry(emptyMap()) { true }) { model.send(HealthEvent.Back) }
                    }
                }
            }
        }
        waitFor(hasText("My health"))
    }

    private fun waitFor(what: SemanticsMatcher) = stage.waitUntil(20_000) { stage.onAllNodes(what).fetchSemanticsNodes().isNotEmpty() }

    private fun openPage(label: String) {
        val row = hasContentDescription("$label,", substring = true) and hasClickAction()
        waitFor(hasTestTag(HEALTH_LIST))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(row)
        stage.onNode(row).performClick()
        waitFor(hasContentDescription("Add Data"))
        stage.waitForIdle()
    }

    private fun goBack() = stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }

    private fun tap(words: String) = stage.onNode(hasText(words) and hasClickAction()).performClick()

    private fun tapValue(words: String) {
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText(words))
        tap(words)
        waitFor(box)
    }

    private fun startAdding(page: String? = null) {
        page?.let(::openPage)
        stage.onNodeWithContentDescription("Add Data").performClick()
        waitFor(box)
    }

    private fun canSave() = stage.waitUntil(20_000) { run.shown.turn.canSave }

    private fun closes() {
        stage.waitUntil(20_000) { run.isClosed }
        stage.waitForIdle()
    }

    /** Nothing in the sheet is cut, and it is drawn over the keyboard. */
    private fun assertSheetIsWhole() {
        stage.waitUntil(20_000) { stage.activity.window.decorView.rootWindowInsets.isVisible(WindowInsets.Type.ime()) }
        stage.waitForIdle()
        stage.assertNothingIsCut()
    }

    private fun walk(fontScale: Float, dark: Boolean) {
        show(fontScale = fontScale, dark = dark)
        openPage("Weight")
        stage.assertNothingIsCut()
        startAdding()
        stage.onNodeWithText("Save").assertIsNotEnabled()
        assertSheetIsWhole()
        stage.onNode(box).performTextInput("999")
        waitFor(hasText("300", substring = true))
        assertSheetIsWhole()
        stage.onNode(box).performTextReplacement("80.5")
        canSave()
        tap("Save")
        closes()
        tapValue("80.5 kg")
        waitFor(hasText("Now 80.5 kg"))
        assertSheetIsWhole()
        tap("Cancel")
        closes()
        goBack()
        openPage("LDL cholesterol")
        tapValue("2.4 mmol/L")
        stage.onNode(box).performTextInput("100")
        stage.waitUntil(20_000) { (run.shown.turn.entry as? Entry.Judged)?.answer?.offer != null }
        assertSheetIsWhole()
        tap(checkNotNull((run.shown.turn.entry as Entry.Judged).answer?.offer).action)
        waitFor(hasText("Now 93 mg/dL"))
        canSave()
        tap("Save")
        closes()
        waitFor(hasText("100 mg/dL"))
        stage.waitForIdle()
        stage.assertNothingIsCut()
    }

    @Test
    fun aSheetIsWholeOverTheKeyboard() = walk(1f, dark = false)

    @Test
    fun aSheetIsWholeAtTwiceTheTextSize() = walk(2f, dark = true)

    @Test
    fun anEmptyRowOffersToAddOneAndItsPageDoes() {
        show(empty(StoreStage.sample))
        val row = hasContentDescription("Weight, No value yet, add one")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(row)
        stage.onNode(row).performClick()
        waitFor(hasText("Add your first value"))
        stage.onNodeWithText("No data yet").fetchSemanticsNode()
        tap("Add your first value")
        waitFor(box)
        stage.onNode(box).performTextInput("80.5")
        canSave()
        tap("Save")
        closes()
        waitFor(hasText("80.5 kg"))
        assertEquals(listOf(80.5), stored(run.text, "weight").map { it.value })
    }

    @Test
    fun aDayThatHoldsAValueIsAskedAboutInTheIPhonesWords() {
        show()
        openPage("Weight")
        for (typed in listOf("80.5", "81.5")) {
            startAdding()
            stage.onNode(box).performTextInput(typed)
            canSave()
            tap("Save")
            if (typed == "80.5") closes() else stage.waitUntil(20_000) { run.isAsking }
        }
        for (words in listOf("This day already has a value", "The old value stays in your record, kept as a mistake.")) waitFor(hasText(words))
        tap("Replace it")
        closes()
        waitFor(hasText("81.5"))
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText("Kept as a mistake"))
        assertFalse("a mistake opens no correction", SemanticsActions.OnClick in stage.onNode(hasText("Kept as a mistake")).fetchSemanticsNode().config)
    }

    @Test
    fun aSecondTapOnSaveDoesNothing() {
        show()
        startAdding("Weight")
        stage.onNode(box).performTextInput("80")
        canSave()
        stage.mainClock.autoAdvance = false
        repeat(2) { stage.onNodeWithText("Save").performClick() }
        stage.mainClock.autoAdvance = true
        closes()
        assertEquals(1, run.disk.recordsWritten)
    }

    @Test
    fun theDayPickerStartsOnTodayAndOffersNoLaterDay() {
        show()
        startAdding("Weight")
        val today = LocalDate.now()
        tap("Day")
        waitFor(hasText("OK"))
        // The phone's calendar names each day in full.
        val name = { day: LocalDate -> DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", Locale.US).format(day) }
        stage.onNode(hasText(name(today), substring = true)).assertIsEnabled()
        val first = today.withDayOfMonth(1)
        val tomorrow = today.plusDays(1)
        if (tomorrow.month != today.month) stage.onNodeWithContentDescription("Change to next month").performClick()
        waitFor(hasText(name(tomorrow), substring = true))
        stage.onNode(hasText(name(tomorrow), substring = true)).assertIsNotEnabled()
        if (tomorrow.month != today.month) stage.onNodeWithContentDescription("Change to previous month").performClick()
        waitFor(hasText(name(first), substring = true))
        stage.onNode(hasText(name(first), substring = true)).performScrollTo().performClick()
        tap("OK")
        stage.waitUntil(20_000) { run.shown.day == first }
    }

    @Test
    fun aUnitIsChosenFromTheMenuAndOneThatFailsSaysSoOnItsOwnPage() {
        show()
        openPage("LDL cholesterol")
        run.disk.choicesFail = true
        run.send(ValuesEvent.UnitTapped(run.page("weight").run { Shown(row, null, seen) }, "conventional"))
        stage.onNodeWithText("Not saved").assertDoesNotExist()
        goBack()
        openPage("Weight")
        stage.onNodeWithText("That could not be saved.").fetchSemanticsNode()
        tap("OK")
        run.disk.choicesFail = false
        val unit = hasText("Unit") and hasClickAction()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(unit)
        stage.onNode(unit).performClick()
        tap("US")
        waitFor(hasText("lbs"))
    }

    @Test
    fun bloodPressureCannotBeChangedYet() {
        show()
        openPage("Blood pressure")
        stage.onNodeWithContentDescription("Add Data").assertIsNotEnabled()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText("124/79", substring = true))
        assertTrue(stage.onAllNodes(hasText("124/79", substring = true) and hasClickAction()).fetchSemanticsNodes().isEmpty())
        assertTrue(stage.onAllNodes(hasText("Tap a value to correct it", substring = true)).fetchSemanticsNodes().isEmpty())
    }

    /** Through the app itself. */
    @Test
    fun aTurnedPhoneKeepsTheSheetInMemoryOnly() {
        waitFor(hasText("My health"))
        startAdding("Weight")
        stage.onNode(box).performTextInput("187.25")
        val values = stage.activity.values
        stage.waitUntil(20_000) { (values.state as Values.Open).sheet.turn.entry is Entry.Judged }
        tap("Day")
        waitFor(hasText("OK"))
        stage.waitForIdle()
        val bundle = Bundle()
        stage.activityRule.scenario.onActivity { instrumentation.callActivityOnSaveInstanceState(it, bundle) }
        val kept = bytesOf(bundle)
        assertEquals(emptyList<String>(), listOf("187.25", "Weight", "Add Data", LocalDate.now().toString()).filter { it in kept })
        // The calendar would keep its month as a place in a list, so nothing at all may be kept.
        assertEquals(emptyList<String>(), composeKeeps(bundle))

        val before = stage.activity
        stage.activityRule.scenario.recreate()
        waitFor(hasText("187.25"))
        assertNotSame(before, stage.activity)
        assertTrue("the page is still behind it", (stage.activity.model.state.value as HealthState.Shown).pages.size == 1)
        goBack()
        waitFor(hasContentDescription("Add Data"))
        assertTrue(stage.activity.values.state is Values.Idle)
    }
}
