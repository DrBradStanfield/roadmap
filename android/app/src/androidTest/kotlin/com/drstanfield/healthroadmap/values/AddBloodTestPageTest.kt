package com.drstanfield.healthroadmap.values

import android.os.Bundle
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.bytesOf
import com.drstanfield.healthroadmap.health.composeKeeps
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Add blood test as it is tapped and typed. */
class AddBloodTestPageTest : ValuePages("add-blood-test-page") {
    private val add = hasText("Add blood test") and hasClickAction()
    private val offer = "Add \u201CZeta marker\u201D as a new test"
    private val search = "Type a blood test name"
    private val number = hasSetTextAction() and hasContentDescription("Zeta marker")
    private val unit = hasSetTextAction() and hasContentDescription("Unit, as the lab printed it")

    private fun openSearch() {
        waitFor(hasTestTag(HEALTH_LIST))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(add)
        stage.onNode(add).performClick()
        waitFor(box and hasContentDescription(search))
        assertNamedOnce(search)
        run.rests()
    }

    private fun typeWords(text: String) {
        stage.onNode(box).performTextReplacement(text)
        run.rests()
        stage.waitForIdle()
    }

    /** TalkBack reads the box's own name and nothing drawn inside it. */
    private fun assertNamedOnce(name: String) {
        val said = stage.onNode(box and hasContentDescription(name)).fetchSemanticsNode().config
        assertEquals(listOf(name) to null, said[SemanticsProperties.ContentDescription] to said.getOrNull(SemanticsProperties.Text))
    }

    private fun walk(fontScale: Float, dark: Boolean) {
        show(fontScale = fontScale, dark = dark)
        openSearch()
        assertSheetIsWhole()
        waitFor(hasText("LDL cholesterol") and hasClickAction())
        typeWords("vitamin d")
        assertSheetIsWhole()
        typeWords("Zeta marker")
        waitFor(hasText(offer))
        assertEquals("nothing else is listed", 1, stage.onAllNodes(hasClickAction() and hasText("Zeta", substring = true) and !hasSetTextAction()).fetchSemanticsNodes().size)
        assertSheetIsWhole()
        tap(offer)
        waitFor(unit)
        assertNamedOnce("Unit, as the lab printed it")
        stage.onNode(number).performTextInput("7.5")
        stage.waitUntil(20_000) { run.shown.turn.entry is Entry.Judged }
        stage.onNodeWithText("Save").assertIsNotEnabled()
        assertSheetIsWhole()
        stage.onNode(unit).performTextInput("zu/L")
        canSave()
        assertEquals("the box keeps its name once it holds a unit", 1, stage.onAllNodes(unit and hasText("zu/L")).fetchSemanticsNodes().size)
        stage.onNodeWithText("Save").assertIsEnabled()
        assertSheetIsWhole()
        tap("Save")
        closes()
        val row = hasContentDescription("Zeta Marker,", substring = true) and hasClickAction()
        waitFor(hasTestTag(HEALTH_LIST))
        stage.waitUntil(20_000) { runCatching { stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(row) }.isSuccess }
        stage.waitForIdle()
        stage.assertNothingIsCut()
    }

    @Test
    fun aNewTestIsFoundNamedSavedAndShown() = walk(1f, dark = false)

    @Test
    fun everyPageIsWholeAtTwiceTheTextSize() = walk(2f, dark = true)

    @Test
    fun aUnitIsPickedFromTheTestsOwnAndTheDayIsAskedAbout() {
        show()
        for (typed in listOf("80", "90")) {
            openSearch()
            typeWords("vitamin d")
            tap("Vitamin D (25-OH)")
            waitFor(hasContentDescription("Vitamin D (25-OH)") and hasSetTextAction())
            stage.onNode(box).performTextInput(typed)
            if (typed == "80") {
                stage.onNode(hasText("Unit") and hasClickAction()).performScrollTo().performClick()
                waitFor(hasText("ng/mL") and hasClickAction())
                assertSheetUnits(listOf("nmol/L", "ng/mL", "\u00B5g/L"))
                tap("ng/mL")
                stage.waitUntil(20_000) { run.shown.shown.unit == "ng/mL" }
                assertEquals("80", run.shown.text)
            }
            canSave()
            tap("Save")
            if (typed == "80") closes() else stage.waitUntil(20_000) { run.isAsking }
        }
        waitFor(hasText("This day already has a value"))
        stage.onNode(hasText("Cancel") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
        stage.waitUntil(20_000) { !run.isAsking }
        assertEquals("90", run.shown.text)
        canSave()
        tap("Save")
        waitFor(hasText("Replace it"))
        tap("Replace it")
        closes()
        assertEquals(2, run.disk.recordsWritten)
    }

    private fun assertSheetUnits(units: List<String>) = units.forEach { waitFor(hasText(it) and hasClickAction()) }

    @Test
    fun cancelAndBackLeaveTheSearchWithNothingWritten() {
        show()
        openSearch()
        tap("Cancel")
        closes()
        openSearch()
        goBack()
        closes()
        openSearch()
        typeWords("Zeta marker")
        tap(offer)
        waitFor(number)
        goBack()
        closes()
        assertEquals(0, run.disk.recordsWritten)
    }

    /** Through the app itself. */
    @Test
    fun aTurnedPhoneKeepsTheSearchAndTheDraftInMemoryOnly() {
        val names = listOf("Zeta", "zeta", "7654", "zu/L", "blood test", "LDL", "erritin")
        fun assertNamesNothing() {
            stage.waitForIdle()
            val bundle = Bundle()
            stage.activityRule.scenario.onActivity { instrumentation.callActivityOnSaveInstanceState(it, bundle) }
            assertEquals(emptyList<String>(), bytesOf(bundle).let { text -> names.filter { it in text } })
            assertEquals(emptyList<String>(), composeKeeps(bundle))
            val before = stage.activity
            stage.activityRule.scenario.recreate()
            stage.waitForIdle()
            assertNotSame(before, stage.activity)
        }
        waitFor(hasText("My health"))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(add)
        stage.onNode(add).performClick()
        waitFor(box)
        stage.onNode(box).performTextReplacement("Zeta marker")
        waitFor(hasText(offer))
        assertNamesNothing()
        waitFor(hasText(offer))
        val values = stage.activity.values
        stage.waitUntil(20_000) { (values.state as Values.Searching).search.turn.canSave }
        tap(offer)
        waitFor(number)
        stage.onNode(number).performTextInput("7654")
        stage.onNode(unit).performTextInput("zu/L")
        stage.waitUntil(20_000) { onMain { (values.state as Values.Open).sheet.turn.canSave } }
        assertNamesNothing()
        waitFor(number)
        val sheet = (stage.activity.values.state as Values.Open).sheet
        assertEquals(listOf("7654", "zu/L", "Zeta marker"), listOf(sheet.text, sheet.shown.unit, sheet.shown.row.label))
        goBack()
        assertTrue(stage.activity.values.state is Values.Idle)
    }
}
