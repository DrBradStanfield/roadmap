package com.drstanfield.healthroadmap.values

import android.os.Bundle
import android.view.WindowInsets
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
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
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.bytesOf
import com.drstanfield.healthroadmap.health.composeKeeps
import com.drstanfield.healthroadmap.health.empty
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import java.time.LocalDate
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    /** The pause runs on the test's clock. The window and the keyboard change in real time, once their frames are drawn. */
    private fun staysWhen(typed: String, away: () -> Unit) {
        stage.mainClock.autoAdvance = false
        stage.onNode(top).performTextReplacement(typed)
        stage.mainClock.advanceTimeBy(50)
        away()
        stage.mainClock.advanceTimeBy(100)
        Thread.sleep(1_000)
        stage.mainClock.advanceTimeBy(2_000)
        stage.mainClock.autoAdvance = true
        stage.waitForIdle()
        assertTrue(typed, stage.onAllNodes(bottom and isFocused).fetchSemanticsNodes().isEmpty())
    }

    private val keyboardShows get() = stage.activity.window.decorView.rootWindowInsets.isVisible(WindowInsets.Type.ime())
    private fun hideKeyboard() = stage.runOnUiThread { stage.activity.window.insetsController?.hide(WindowInsets.Type.ime()) }

    /** Its animation moves the insets after it says it is gone. */
    private fun closeKeyboard() {
        assertSheetIsWhole()
        hideKeyboard()
        stage.waitUntil(20_000) { !keyboardShows }
        Thread.sleep(1_000)
        stage.waitForIdle()
    }

    private fun judged() {
        stage.waitUntil(20_000) { run.shown.turn.entry is Entry.Judged }
        stage.mainClock.advanceTimeBy(50)
    }

    @Test
    fun theDayOpenedDuringThePauseKeepsTheFocus() {
        show()
        startReading()
        closeKeyboard()
        staysWhen("95") {
            judged()
            tap("Day")
        }
        waitFor(hasText("OK"))
    }

    @Test
    fun aKeyboardClosedDuringThePauseStaysClosed() {
        show()
        startReading()
        assertSheetIsWhole()
        staysWhen("95") {
            judged()
            hideKeyboard()
        }
        assertFalse(keyboardShows)
    }

    /** As with a keyboard of the person's own, a number typed without the phone's still moves on. */
    @Test
    fun aNumberTypedWithNoKeyboardOnScreenMovesOn() {
        show()
        startReading()
        closeKeyboard()
        stage.onNode(top).performTextInput("95")
        waitFor(bottom and isFocused)
    }

    @Test
    fun focusThatLeftTheBoxesIsNotTakenBack() {
        show()
        startReading()
        closeKeyboard()
        staysWhen("95") {
            judged()
            stage.runOnUiThread { stage.activity.currentFocus?.clearFocus() }
        }
    }

    @Test
    fun theDayOpenedBeforeTheEngineAnswersKeepsTheFocus() {
        val answer = CompletableDeferred<Unit>()
        show(judge = { sheet, editing ->
            if (sheet.text == "128") answer.await()
            run.store.values.judge(sheet, editing)
        })
        startReading()
        staysWhen("128") {
            tap("Day")
            stage.mainClock.advanceTimeBy(100)
            Thread.sleep(1_000)
            answer.complete(Unit)
            judged()
        }
        waitFor(hasText("OK"))
    }

    @Test
    fun textABoxCanNeverTakeIsRefusedAsItIsTyped() {
        show()
        startReading()
        stage.onNode(top).performTextInput("128")
        waitFor(bottom and isFocused)
        stage.onNode(bottom).performTextInput("82")
        for (never in listOf("82 ", "82.5", "0082", "120/80")) {
            stage.onNode(bottom).performTextReplacement(never)
            stage.onNode(bottom).assert(hasText("82"))
        }
        canSave()
        tap("Cancel")
        closes()
        goBack()
        startAdding("Weight")
        stage.onNode(box).performTextInput("80.5")
        for (never in listOf("80.5 ", "1,234.5", "80.5555")) {
            stage.onNode(box).performTextReplacement(never)
            stage.onNode(box).assert(hasText("80.5"))
        }
        canSave()
    }

    /** A lab may name a test of its own that way. */
    @Test
    fun aLabsOwnTestUnderTheSameNameTakesOneNumber() {
        show()
        val row = run.page("weight").row.copy(metric = BLOOD_PRESSURE, series = "lab", unit = "u")
        run.send(ValuesEvent.Opened(Shown(row, null, run.page("weight").seen), LocalDate.now()))
        waitFor(box)
        assertEquals(1, stage.onAllNodes(box).fetchSemanticsNodes().size)
        stage.onNode(box).performTextInput("7.5")
        canSave()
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
        showAll()
        waitFor(hasText("131/84 mmHg"))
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
        showAll()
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
