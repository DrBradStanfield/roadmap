package com.drstanfield.healthroadmap.values

import android.os.Bundle
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.bytesOf
import com.drstanfield.healthroadmap.health.composeKeeps
import com.drstanfield.healthroadmap.health.empty
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. A blood pressure typed in its two boxes, and a value swiped away. */
class PressurePageTest : ValuePages("pressure-page") {
    private val top = hasSetTextAction() and hasContentDescription("Systolic")
    private val bottom = hasSetTextAction() and hasContentDescription("Diastolic")
    private val isFocused = SemanticsMatcher.expectValue(SemanticsProperties.Focused, true)

    private fun startReading() {
        openPage("Blood pressure")
        stage.onNode(hasContentDescription("Add Data")).performClick()
        waitFor(top)
    }

    private fun walk(fontScale: Float, dark: Boolean) {
        show(fontScale = fontScale, dark = dark)
        startReading()
        stage.onNodeWithText("Save").assertIsNotEnabled()
        assertSheetIsWhole()
        stage.onNode(top).performTextInput("100")
        waitFor(bottom and isFocused)
        stage.onNode(bottom).performTextInput("120")
        waitFor(hasText("The top number (systolic) must be higher", substring = true))
        assertSheetIsWhole()
        stage.onNode(bottom).performTextReplacement("80")
        canSave()
        tap("Save")
        closes()
        tapValue(run.page(BLOOD_PRESSURE).history.rows.first { it.status == "active" }.value + " mmHg", top)
        waitFor(hasText("Now 100/80 mmHg"))
        assertSheetIsWhole()
        tap("Cancel")
        closes()
        askToRemove("100/80 mmHg")
        stage.waitForIdle()
        stage.assertNothingIsCut()
        tap("Keep it")
    }

    private fun askToRemove(value: String) {
        val row = hasText(value) and hasClickAction()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(row)
        stage.onNode(row).performTouchInput { swipeLeft() }
        waitFor(hasText("Remove this value?"))
    }

    @Test
    fun aReadingIsTypedSavedAndShownOverTheKeyboard() = walk(1f, dark = false)

    @Test
    fun aReadingIsWholeAtTwiceTheTextSize() = walk(2f, dark = true)

    @Test
    fun anEmptyRowOffersToAddOne() {
        show(empty(StoreStage.sample))
        val row = hasContentDescription("Blood pressure, No value yet, add one")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(row)
        stage.onNode(row).performClick()
        waitFor(hasText("Add your first value"))
        tap("Add your first value")
        waitFor(top)
        stage.onNode(top).assertIsFocused()
    }

    @Test
    fun onlyAKeyMovesThePersonOnAndAShortNumberWaitsFirst() {
        show()
        startReading()
        stage.onNode(top).performTextInput("12")
        staysOnTheTopBox(whenLeft = true)
        stage.onNode(top).performTextReplacement("95")
        staysOnTheTopBox(whenLeft = false)
        stage.onNode(bottom).assertIsFocused()
        // Going back to look at the number is not typing it.
        stage.onNode(top).performClick()
        stage.waitUntil(20_000) { run.shown.at == Place.TOP }
        staysOnTheTopBox(whenLeft = true)
    }

    /** As the engine answers, and with `whenLeft` after the pause too. */
    private fun staysOnTheTopBox(whenLeft: Boolean) {
        stage.waitUntil(20_000) { run.shown.turn.entry is Entry.Judged }
        stage.waitForIdle()
        stage.onNode(top).assertIsFocused()
        stage.mainClock.autoAdvance = false
        stage.mainClock.advanceTimeBy(2_000)
        stage.mainClock.autoAdvance = true
        stage.waitForIdle()
        if (whenLeft) stage.onNode(top).assertIsFocused()
    }

    @Test
    fun aDayThatHoldsAReadingIsAskedAboutInTheIPhonesWords() {
        show()
        startReading()
        val held = run.page(BLOOD_PRESSURE).history.rows.first { it.status == "active" }
        stage.onNode(top).performTextInput("131")
        stage.onNode(bottom).performTextInput("84")
        run.day(held.day)
        canSave()
        tap("Save")
        for (words in listOf("This day already has a blood pressure", "The old value stays in your record, kept as a mistake.")) waitFor(hasText(words))
        tap("Replace it")
        closes()
        waitFor(hasText("131/84 mmHg"))
    }

    @Test
    fun aValueSwipedAwayIsAskedAboutFirstAndThenKeptAsAMistake() {
        show()
        openPage("Blood pressure")
        val held = run.page(BLOOD_PRESSURE).history.rows.first { it.status == "active" }
        val value = "${held.value} mmHg"
        askToRemove(value)
        assertEquals(StoreStage.sample, run.text)
        tap("Keep it")
        closes()
        // TalkBack's own way, named with its day.
        val row = stage.onNode(hasText(value) and hasClickAction())
        val action = checkNotNull(row.fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)).single()
        assertTrue(action.label, action.label.startsWith("Remove, ") && action.label.length > "Remove, ".length)
        stage.runOnIdle { action.action() }
        waitFor(hasText("Remove this value?"))
        tap("Remove this value")
        closes()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText("Kept as a mistake"))
        val gone = stage.onNode(hasText("Kept as a mistake")).fetchSemanticsNode().config
        assertTrue("a mistake is neither corrected nor removed", SemanticsActions.OnClick !in gone && SemanticsActions.CustomActions !in gone)
    }

    /** Through the app itself. */
    @Test
    fun aTurnedPhoneKeepsBothNumbersAndTheQuestionInMemoryOnly() {
        waitFor(hasText("My health"))
        startReading()
        stage.onNode(top).performTextInput("187")
        waitFor(bottom and isFocused)
        stage.onNode(bottom).performTextInput("113")
        val bundle = Bundle()
        fun kept(): String {
            stage.waitForIdle()
            stage.activityRule.scenario.onActivity { instrumentation.callActivityOnSaveInstanceState(it, bundle) }
            assertEquals(emptyList<String>(), composeKeeps(bundle))
            return bytesOf(bundle)
        }
        kept().let { assertEquals(emptyList<String>(), listOf("187", "113", "Systolic", "Blood pressure").filter { word -> word in it }) }
        stage.activityRule.scenario.recreate()
        waitFor(hasText("187"))
        waitFor(bottom and isFocused)
        stage.onNode(hasText("113")).fetchSemanticsNode()
        tap("Cancel")
        waitFor(hasContentDescription("Add Data"))
        stage.waitForIdle()
        val value = checkNotNull(Regex("\\d+/\\d+ mmHg").find(allText())).value
        askToRemove(value)
        kept().let { assertEquals(emptyList<String>(), listOf(value, "Remove this value", "Blood pressure").filter { word -> word in it }) }
        stage.activityRule.scenario.recreate()
        waitFor(hasText("Remove this value?"))
        tap("Keep it")
    }

    private fun allText() = stage.onAllNodes(hasText("mmHg", substring = true) and hasClickAction()).fetchSemanticsNodes()
        .joinToString { node -> node.config.getOrNull(SemanticsProperties.Text).orEmpty().joinToString(" ") }
}
