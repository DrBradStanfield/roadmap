package com.drstanfield.healthroadmap.values

import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.performClick
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5, AC28, AC29, US-04 AC12. A value swiped away on its page. */
class RemovalPageTest : ValuePages("removal-page") {
    /** The value on ferritin's page, a lab's own test with only that one. */
    private fun onlyValue(): String {
        show()
        openPage("Ferritin")
        val history = run.page("ferritin").history
        return "${history.rows.single().value} ${history.rows.single().unit ?: history.unit}"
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
        val config = row.fetchSemanticsNode().config
        assertEquals("Opens a correction", config[SemanticsActions.OnClick].label)
        val actions = config[SemanticsActions.CustomActions]
        val action = actions.single { it.label.startsWith("Remove, ") }
        assertEquals("Correct, " + action.label.substringAfter(", "), actions.single { it !== action }.label)
        assertTrue(action.label, action.label.startsWith("Remove, ") && action.label.length > "Remove, ".length)
        stage.runOnIdle { action.action() }
        waitFor(hasText("Remove this value?"))
        tap("Remove this value")
        closes()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText("Kept as a mistake"))
        val gone = stage.onNode(hasText("Kept as a mistake")).fetchSemanticsNode().config
        assertTrue("a mistake is neither corrected nor removed", SemanticsActions.OnClick !in gone && SemanticsActions.CustomActions !in gone)
    }

    @Test
    fun fullSwipeWaitsForCorrect() {
        val value = onlyValue()
        showAll()
        val row = hasText(value) and hasClickAction()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(row)
        stage.onNode(row).performTouchInput { swipeLeft() }
        stage.waitForIdle()
        assertTrue(run.model.state is Values.Idle)
        stage.onNode(hasText("Correct") and hasClickAction()).performClick()
        waitFor(box)
        assertTrue(run.model.state is Values.Open)
    }

    @Test
    fun theOnlyValueOfATestStaysOnItsPageAsAMistake() {
        askToRemove(onlyValue())
        tap("Remove this value")
        closes()
        waitFor(hasText("Kept as a mistake"))
        goBack()
        waitFor(hasText("Ferritin") and !hasClickAction())
    }

    @Test
    fun aRefusalShowsWhenAnotherPhoneRemovedTheOnlyValue() {
        val value = onlyValue()
        val id = stored(run.text, "ferritin").single().id
        askToRemove(value)
        run.changeElsewhere { rowChanged(it, id, "status", JsonPrimitive("entered-in-error"), "labValues") }
        tap("Remove this value")
        waitFor(hasText("Not saved: your record changed since you asked."))
        tap("OK")
        waitFor(hasText("Kept as a mistake"))
    }

    @Test
    fun aSlowDragShortOfHalfTheRowAsksNothing() {
        val row = hasText(onlyValue()) and hasClickAction()
        showAll()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(row)
        stage.onNode(row).performTouchInput {
            down(center)
            repeat(30) { moveBy(Offset(-width / 100f, 0f), 50) }
            advanceEventTime(300)
            up()
        }
        stage.waitForIdle()
        assertTrue(run.model.state is Values.Idle)
    }
}
