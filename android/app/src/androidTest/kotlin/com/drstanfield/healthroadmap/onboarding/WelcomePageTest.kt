package com.drstanfield.healthroadmap.onboarding

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.Stage
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.WelcomePage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

private val words by lazy { QuestionWords.read(appText("shared-constants.json")) }
private val story get() = words.welcomeWords

private fun Stage.welcome(scale: Float, units: String, start: () -> Unit = {}) {
    activityRule.scenario.onActivity { activity ->
        activity.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                RoadmapTheme { WelcomePage(FirstRun.Welcome(), words, { units }, start) }
            }
        }
    }
    waitForIdle()
}

private fun Stage.checkStill(scale: Float) {
    var starts = 0
    welcome(scale, US) { starts++ }
    onAllNodes(hasClickAction()).assertCountEquals(1)
    onNodeWithText(story.start).assertIsDisplayed()
    for (example in story.conventional) {
        onNodeWithText(example.value).assertDoesNotExist()
        onNodeWithText(example.value, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        onNodeWithText(example.unit, useUnmergedTree = true).assertIsDisplayed()
    }
    onAllNodesWithText(story.recorded, useUnmergedTree = true).assertCountEquals(3)
    for (text in listOf(story.numbers, story.record, story.privacy, words.phoneWords.place, story.never, story.education)) {
        onNodeWithText(text, useUnmergedTree = true).performScrollTo().assertIsDisplayed()
    }
    assertNothingIsCut()
    val before = onRoot().captureToImage().asAndroidBitmap()
    mainClock.advanceTimeBy(4000)
    assertTrue(before.sameAs(onRoot().captureToImage().asAndroidBitmap()))
    onNodeWithText(story.start).assertIsDisplayed().performClick()
    assertEquals(1, starts)
}

/** US-83 AC5. */
class WelcomePageTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>(object : MotionDurationScale { override val scaleFactor = 1f })

    @Test
    fun examplesThenTicksThenPrivacyThenExamplesAgain() = with(stage) {
        mainClock.autoAdvance = false // before drawing: the test clock cancels an endless animation otherwise
        welcome(1f, "si")
        mainClock.advanceTimeBy(1800)
        for (row in story.si) onNodeWithText(row.value, useUnmergedTree = true).assertIsDisplayed()
        mainClock.advanceTimeBy(3600)
        onAllNodesWithText(story.recorded, useUnmergedTree = true).assertCountEquals(3)
        mainClock.advanceTimeBy(3600)
        onNodeWithText(story.never, useUnmergedTree = true).assertIsDisplayed()
        mainClock.advanceTimeBy(3600)
        onNodeWithText(story.numbers, useUnmergedTree = true).assertIsDisplayed()
        onAllNodes(hasClickAction()).assertCountEquals(1)
        mainClock.autoAdvance = true
    }

    @Test
    fun largeTypeHasTimeToRead() = stage.checkStill(2f)
}

class StillWelcomeTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>(object : MotionDurationScale { override val scaleFactor = 0f })

    @Test
    fun everyPictureStandsStill() = stage.checkStill(1f)

    @Test
    fun everyPictureStandsStillAtTwiceTheSize() = stage.checkStill(2f)
}
