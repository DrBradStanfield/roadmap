package com.drstanfield.healthroadmap.onboarding

import android.os.Bundle
import android.view.WindowInsets
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.SEX
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.bytesOf
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.ui.FirstRunPages
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC5. The first run as it is tapped and typed, in the app's own window. */
class FirstRunScreenTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    private val run = FirstRunStage("first-run-screen")

    @After
    fun leave() {
        run.stage.clear()
    }

    private fun show(fontScale: Float = 1f, dark: Boolean = false) {
        val words = QuestionWords.read(appText("shared-constants.json"))
        val model = run.open()
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale), LocalSaveableStateRegistry provides SaveableStateRegistry(emptyMap()) { true }) {
                    RoadmapTheme(dark) { Box(Modifier.fillMaxSize()) { FirstRunPages(model.state, words, model::send) } }
                }
            }
        }
        stage.waitForIdle()
    }

    private fun tap(words: String) = stage.onNode(hasText(words) and hasClickAction()).performClick()

    private fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodes(hasText(words)).fetchSemanticsNodes().size == 1 }

    private fun pick(label: String, choice: String) {
        stage.onNode(hasText(label) and hasClickAction()).performScrollTo().performClick()
        waitFor(choice)
        stage.onNodeWithText(choice).performScrollTo().performClick()
        stage.waitForIdle()
    }

    private fun waitForReady() = stage.waitUntil(20_000) { run.model.question.canContinue }

    /** Nothing on the page is cut, and its button stands clear of the keyboard. */
    private fun assertPageIsWhole(button: String?) {
        stage.waitForIdle()
        stage.assertNothingIsCut()
        // The keyboard slides in, and the page follows it.
        fun keyboard() = stage.activity.window.decorView.run { height - rootWindowInsets.getInsets(WindowInsets.Type.ime()).bottom }
        button?.let { stage.waitUntil("the keyboard covers $it", 5_000) { stage.onNodeWithText(it).fetchSemanticsNode().boundsInWindow.bottom <= keyboard() } }
    }

    private fun keyboardIsUp() = stage.waitUntil(20_000) { stage.activity.window.decorView.rootWindowInsets.isVisible(WindowInsets.Type.ime()) }

    private fun walk(fontScale: Float, dark: Boolean) {
        show(fontScale, dark)
        assertPageIsWhole("Get started")
        tap("Get started")
        waitFor("What is your sex?")
        stage.onNodeWithContentDescription("Question 1 of 4").fetchSemanticsNode()
        assertPageIsWhole(null)
        tap("Male")
        waitFor("When were you born?")
        stage.onNodeWithText("Continue").assertIsNotEnabled()
        assertPageIsWhole("Continue")
        pick("Year", "1985")
        pick("Month", "March")
        waitForReady()
        assertPageIsWhole("Continue")
        tap("Continue")
        waitFor("How tall are you?")
        keyboardIsUp()
        assertPageIsWhole("Continue")
        stage.onNodeWithContentDescription("Feet").performTextInput("5")
        stage.onNodeWithContentDescription("Inches").performTextInput("10")
        waitForReady()
        tap("Continue")
        waitFor("What do you weigh?")
        keyboardIsUp()
        stage.onNodeWithContentDescription("Weight in pounds").performTextInput("1800")
        waitForReady()
        tap("Continue")
        stage.waitUntil(20_000) { (run.model.question.entry as? Entry.Judged)?.words != null }
        assertPageIsWhole("Continue")
        stage.onNodeWithContentDescription("Weight in pounds").assertTextContains("1800")
    }

    @Test
    fun everyStepIsWholeOverTheKeyboard() = walk(1f, dark = false)

    @Test
    fun everyStepIsWholeAtTwiceTheTextSize() = walk(2f, dark = true)

    @Test
    fun theSystemsBackGoesOneQuestionBackAndTheAnswerIsStillThere() {
        show()
        tap("Get started")
        waitFor("What is your sex?")
        tap("Female")
        waitFor("When were you born?")
        stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        waitFor("What is your sex?")
        stage.onNode(hasText("Female") and hasClickAction()).assertIsSelected().assertIsEnabled()
        assertEquals(0, stage.onAllNodes(hasContentDescription("Back")).fetchSemanticsNodes().size)
    }

    /** The page that slides away is still on screen for a moment, and takes a second tap. */
    @Test
    fun aDoubleTapNeverAnswersTheNextQuestion() {
        show()
        stage.mainClock.autoAdvance = false
        stage.onNodeWithText("Get started").run {
            performClick()
            performClick()
        }
        stage.mainClock.autoAdvance = true
        waitFor("What is your sex?")
        assertEquals(1, run.stage.disk.recordsWritten)
        run.answerThrough(HEIGHT)
        run.model.tell(FirstRunEvent.BackTapped(WEIGHT))
        waitFor("How tall are you?")
        waitForReady()
        stage.mainClock.autoAdvance = false
        stage.onNodeWithText("Continue").performClick()
        stage.waitUntil(20_000) { run.model.question.step == WEIGHT && run.model.question.entry is Entry.Judged }
        stage.mainClock.advanceTimeBy(32)
        for (button in 0 until stage.onAllNodes(hasText("Continue")).fetchSemanticsNodes().size) stage.onAllNodes(hasText("Continue"))[button].performClick()
        stage.mainClock.autoAdvance = true
        stage.waitForIdle()
        assertEquals(WEIGHT, run.model.question.step)
        assertTrue(run.mark.exists())
    }

    @Test
    fun aSecondTapOnTheBackThatSlidesAwayDoesNothing() {
        run.open()
        run.start()
        run.answerThrough(HEIGHT)
        show()
        waitFor("What do you weigh?")
        stage.mainClock.autoAdvance = false
        val backs = stage.onAllNodes(hasContentDescription("Back"))
        backs[0].performClick()
        stage.waitUntil(20_000) { run.model.question.step == HEIGHT && run.model.question.entry is Entry.Judged }
        stage.mainClock.advanceTimeBy(64)
        val places = backs.fetchSemanticsNodes().map { it.boundsInRoot.left }
        assertEquals("both pages are on screen", 2, places.size)
        backs[places.indexOf(places.max())].performClick()
        stage.mainClock.autoAdvance = true
        stage.waitForIdle()
        assertEquals(HEIGHT, run.model.question.step)
    }

    @Test
    fun whatAndroidKeepsHoldsNoAnswerAndNoQuestion() {
        run.open()
        run.start()
        run.answerThrough(HEIGHT)
        show()
        keyboardIsUp()
        stage.onNodeWithContentDescription("Weight in pounds").performTextInput("187.25")
        stage.waitForIdle()
        val bundle = Bundle()
        stage.activityRule.scenario.onActivity { instrumentation.callActivityOnSaveInstanceState(it, bundle) }
        val kept = bytesOf(bundle)
        assertTrue("the search finds what is there", "187.25" in bytesOf(Bundle().apply { putString("planted", "187.25") }))
        assertEquals(emptyList<String>(), listOf("187.25", "weigh", "Weigh", "WEIGHT", SEX.name, "1985").filter { it in kept })
    }
}
