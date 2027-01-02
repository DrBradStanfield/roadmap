package com.drstanfield.healthroadmap.values

import androidx.compose.ui.test.assertIsDisplayed
import android.view.WindowInsets
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.ui.EraseControls
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import com.drstanfield.healthroadmap.ui.MEASURE_LIST
import com.drstanfield.healthroadmap.ui.MedicineControls
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.ScreeningControls
import com.drstanfield.healthroadmap.ui.SupplementControls
import com.drstanfield.healthroadmap.ui.ValueControls
import org.junit.After
import org.junit.Rule

/** The app's own window over a test's own record, and what a person does on a test's page. */
abstract class ValuePages(name: String) {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    internal val run = ValuesStage(name)
    protected val box = hasSetTextAction()

    @After
    fun leave() {
        run.stage.clear()
    }

    /** The app's screens over the test's own record. */
    protected fun show(record: String = StoreStage.sample, fontScale: Float = 1f, dark: Boolean = false, judge: ValueJudge? = null) {
        run.open(record, judge)
        stage.activityRule.scenario.onActivity { activity ->
            val model = RecordModel(activity.application, run.store)
            activity.setContent {
                val state by model.state.collectAsState()
                val erase by run.store.eraser.state.collectAsState()
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                    RoadmapTheme(dark) {
                        RoadmapApp(state, model.tints, ValueControls(run.model.state, model.words, run.model::pick, run.model::send), EraseControls(erase, model.words, run.store.eraser::send), ScreeningControls(Screenings.Idle(), model.words) {}, SupplementControls(Supplements.Idle(), model.words, null), MedicineControls(Medicines.Idle, model.words, null), model::figure, model::open, SaveableStateRegistry(emptyMap()) { true }) { model.send(HealthEvent.Back) }
                    }
                }
            }
        }
        waitFor(hasText("My health"))
    }

    protected fun waitFor(what: SemanticsMatcher) = stage.waitUntil(20_000) { stage.onAllNodes(what).fetchSemanticsNodes().isNotEmpty() }

    protected fun openPage(label: String) {
        val row = hasContentDescription("$label,", substring = true) and hasClickAction()
        waitFor(hasTestTag(HEALTH_LIST))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(row)
        stage.onNode(row).performClick()
        waitFor(hasContentDescription("Add Data"))
        stage.waitForIdle()
    }

    /** From a test's page to every value of it, unless they are up. */
    protected fun showAll() {
        if (stage.onAllNodes(hasTestTag(HISTORY_LIST)).fetchSemanticsNodes().isNotEmpty()) return
        stage.onNodeWithTag(MEASURE_LIST).performScrollToNode(hasText("Show All Data"))
        tap("Show All Data")
        waitFor(hasTestTag(HISTORY_LIST))
        stage.waitForIdle()
    }

    protected fun goBack() = stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }

    protected fun tap(words: String) = stage.onNode(hasText(words) and hasClickAction()).performClick()

    protected fun tapValue(words: String, opens: SemanticsMatcher = box) {
        showAll()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText(words))
        tap(words)
        waitFor(opens)
    }

    protected fun startAdding(page: String? = null) {
        page?.let(::openPage)
        stage.onNodeWithContentDescription("Add Data").performClick()
        waitFor(box)
    }

    protected fun canSave() = stage.waitUntil(20_000) { run.shown.turn.canSave }

    protected fun closes() {
        stage.waitUntil(20_000) { run.isClosed }
        stage.waitForIdle()
    }

    /** Nothing in the sheet is cut, and it is drawn over the keyboard. */
    protected fun assertSheetIsWhole() {
        stage.waitUntil(20_000) { stage.activity.window.decorView.rootWindowInsets.isVisible(WindowInsets.Type.ime()) }
        stage.waitForIdle()
        stage.assertNothingIsCut()
    }

    protected fun askToRemove(value: String) {
        showAll()
        val row = hasText(value) and hasClickAction()
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(row)
        stage.onNode(row).performTouchInput { swipeLeft() }
        stage.onNode(hasText("Remove this value?")).assertDoesNotExist()
        stage.onNode(hasText("Correct") and hasClickAction()).assertIsDisplayed()
        stage.onNode(hasText("Remove") and hasClickAction()).assertIsDisplayed().performClick()
        waitFor(hasText("Remove this value?"))
    }
}
