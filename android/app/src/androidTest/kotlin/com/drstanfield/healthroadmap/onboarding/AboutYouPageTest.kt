package com.drstanfield.healthroadmap.onboarding

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.healthOf
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.health.show
import com.drstanfield.healthroadmap.record.opened
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC5. About you, in the app itself over the made-up record, and over a record with nothing in it. */
class AboutYouPageTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    private val store get() = stage.activity.model.store
    private val profile get() = runBlocking { store.opened().profile }

    private fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodes(hasText(words)).fetchSemanticsNodes().isNotEmpty() }

    private fun open() {
        waitFor("My health")
        stage.onNodeWithContentDescription("Settings").performClick()
        waitFor(SharedWords.BIRTH_YEAR)
    }

    /** US-83 AC30 */
    @Test
    fun settingsHasOneTitleAndDoneReturnsToMyHealth() {
        open()
        stage.onNodeWithText("Settings").assertIsDisplayed()
        stage.onNodeWithText(SharedWords.ABOUT_YOU).assertIsDisplayed()
        stage.onNodeWithText("Your record").performScrollTo().assertIsDisplayed()
        stage.onNodeWithText("Done").performClick()
        waitFor("My health")
    }

    private fun pick(label: String, choice: String) {
        stage.onNode(hasText(label) and hasClickAction()).performClick()
        waitFor(choice)
        stage.onNodeWithText(choice).performScrollTo().performClick()
    }

    @Test
    fun eachDetailIsSavedAsItIsPicked() {
        open()
        val before = runBlocking { store.opened() }
        try {
            stage.assertNothingIsCut()
            assertSaysWhereTheRecordIs()
            stage.onNodeWithText("Female").performClick()
            stage.waitUntil(20_000) { profile.sex == "female" }
            stage.onNodeWithText("Male").performClick()
            stage.waitUntil(20_000) { profile.sex == "male" }
            pick(SharedWords.BIRTH_YEAR, "1981")
            stage.waitUntil(20_000) { profile.birthYear == 1981L }
            pick(SharedWords.BIRTH_MONTH, "February")
            stage.waitUntil(20_000) { profile.birthMonth == 2L }

            stage.onNodeWithText("Height").performClick()
            val box = hasSetTextAction()
            stage.onNode(box).performTextInput("999")
            stage.waitUntil(20_000) { (stage.activity.aboutYou.state as AboutYou.Height).question.canContinue }
            stage.onNodeWithText("Save").performClick()
            stage.waitUntil(20_000) { ((stage.activity.aboutYou.state as AboutYou.Height).question.entry as? Entry.Judged)?.words != null }
            stage.onNode(box and hasText("999")).fetchSemanticsNode()
            stage.onNode(box).performTextReplacement("1,,")
            stage.onNode(box and hasText("999")).fetchSemanticsNode()
            stage.onNode(box).performTextReplacement("")
            stage.waitForIdle()
            stage.onNodeWithText("Save").assertIsNotEnabled()
            stage.onNode(box).performTextReplacement("171")
            stage.waitUntil(20_000) { (stage.activity.aboutYou.state as AboutYou.Height).question.canContinue }
            stage.onNodeWithText("Save").performClick()
            waitFor("171 cm")
            assertEquals("171", profile.height)
        } finally {
            val old = before.profile
            runBlocking { store.save(EngineEdit.Profile(old.sex, old.birthYear?.toDouble(), old.birthMonth?.toDouble(), old.height?.toDouble()), before.seen) }
        }
    }

    private fun assertSaysWhereTheRecordIs() {
        stage.onNode(hasText("On this phone only") and hasText("Saved only on this phone and left out of its backups.")).performScrollTo().assertIsDisplayed()
        stage.assertNothingIsCut()
    }

    @Test
    fun whereTheRecordIsKeptIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            open()
            assertSaysWhereTheRecordIs()
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }

    @Test
    fun aMonthTheNewYearHasNotReachedMovesBackToItsLatest() {
        val run = FirstRunStage("about-you")
        try {
            run.open()
            run.start()
            runBlocking { run.store.save(EngineEdit.Profile(birthYear = 1985.0, birthMonth = 12.0), run.store.opened().seen) }
            val model = onMain { AboutYouModel(run.store) }
            onMain { model.pickYear(2026, Instant.parse("2026-03-10T12:00:00Z")) }
            waitUntil("the pick is over") { model.state is AboutYou.Showing }
            assertEquals(AboutYou.Showing(), model.state)
            assertEquals(2026L to 3L, runBlocking { run.store.opened().profile.run { birthYear to birthMonth } })

            run.stage.disk.isFull = true
            onMain { model.send(AboutYouEvent.Picked(EngineEdit.Profile(sex = "male"))) }
            waitUntil("the pick is over") { model.state is AboutYou.Showing }
            assertEquals(AboutYou.Showing(SharedWords.NOT_SAVED), model.state)
        } finally {
            run.stage.clear()
        }
    }

    @Test
    fun aRecordWithNothingInItLeadsToAboutYou() {
        val run = FirstRunStage("about-you-empty")
        try {
            run.open()
            run.start()
            val health = checkNotNull(healthOf(runBlocking { run.store.opened() }.health.screen))
            val state = stage.show(HealthState.Shown(health))
            stage.onNodeWithText("Add your sex and height in ${SharedWords.ABOUT_YOU}, and your cards appear here.").fetchSemanticsNode()
            stage.onNodeWithText("Add your details").performClick()
            stage.waitForIdle()
            assertTrue((state() as HealthState.Shown).pages.single().key == "aboutYou")
        } finally {
            run.stage.clear()
        }
    }
}
