package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.semantics.SemanticsActions
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.tints
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.onboarding.FirstRunStage
import com.drstanfield.healthroadmap.onboarding.Tour
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.values.Values
import androidx.lifecycle.lifecycleScope
import com.drstanfield.healthroadmap.onboarding.Place
import com.drstanfield.healthroadmap.onboarding.TipAction
import com.drstanfield.healthroadmap.upload.Door
import com.drstanfield.healthroadmap.upload.LocalUploads
import com.drstanfield.healthroadmap.upload.UploadEntry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** US-83 AC5 */
class TourPageTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>(object : MotionDurationScale { override val scaleFactor = 0f })
    private val run = FirstRunStage("tour-page")

    @After
    fun leave() {
        run.stage.clear()
    }

    /** US-83 AC26 */
    @Test fun lastTipStartsAnUpload() {
        run.open()
        run.start()
        run.answerThrough(WEIGHT)
        val shared = appText("shared-constants.json")
        val plan = QuestionWords.read(shared).tour
        val tip = Tour.Showing(Place(plan.tips.lastIndex, 0))
        val actions = mutableListOf<TipAction>()
        val activity = stage.activity
        val entry = UploadEntry(activity.application, run.store, activity.lifecycleScope, shared)
        stage.activityRule.scenario.onActivity {
            it.setContent {
                RoadmapTheme {
                    CompositionLocalProvider(LocalUploads provides entry) {
                        TourTip(plan, TourControls(tip) { event -> actions += event.action })
                    }
                }
            }
        }
        val upload = stage.onNodeWithText(entry.word("label")).performScrollTo()
        assertEquals("Upload a lab report or clinic letter", upload.fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        upload.performClick()
        stage.waitUntil(20_000) { entry.door == Door.Consent || entry.door == Door.Sources }
        assertEquals(listOf(TipAction.Close), actions)
        stage.runOnIdle { entry.close() }
    }

    @Test
    fun atTwiceTheSizeWithoutMotion() {
        run.open()
        run.start()
        run.answerThrough(WEIGHT)
        val store = run.store
        val health = checkNotNull(store.open).health
        val words = QuestionWords.read(appText("shared-constants.json"))
        val values = ValueControls(Values.Idle(), words) {}
        val supplements = SupplementControls(Supplements.Idle(), words, null)
        val medicines = MedicineControls(Medicines.Idle, words, null)
        val colours = tints
        val figures = Figures(words.figureWords) { null }
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                val tour by store.tour.collectAsState()
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f), LocalFigures provides figures, LocalTour provides TourControls(tour, store::tip)) {
                    RoadmapTheme { HealthList(health, colours, values, supplements, medicines, {}, null) }
                }
            }
        }
        for (tip in words.tour.tips) {
            stage.waitUntil(20_000) { stage.onAllNodes(hasText(tip.line)).fetchSemanticsNodes().size == 1 }
            stage.onNodeWithText(tip.line).performScrollTo().assertIsDisplayed()
            stage.onNodeWithContentDescription(tip.spoken).performScrollTo().assertIsDisplayed()
            tip.skip?.let { stage.onNodeWithText(it).performScrollTo().assertIsDisplayed() }
            stage.onNode(hasText(tip.next) and hasClickAction()).performScrollTo().assertIsDisplayed().performClick()
        }
        stage.waitUntil(20_000) { store.tour.value == Tour.Done }
        stage.onNodeWithText("My health").assertIsDisplayed()
        run.open()
        assertEquals(Tour.Done, run.store.tour.value)
    }
}
