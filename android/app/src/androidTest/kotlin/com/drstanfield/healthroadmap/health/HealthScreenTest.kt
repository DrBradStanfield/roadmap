package com.drstanfield.healthroadmap.health

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import com.drstanfield.healthroadmap.ui.MEASURE_LIST
import com.drstanfield.healthroadmap.ui.colourOf
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC4. What is expected comes from the engine's answer, never from the screen's own lines. */
class HealthScreenTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    private val reader = runBlocking { openSample() }
    private val health = checkNotNull(runBlocking { reader.health() })

    @After
    fun leave() = reader.close()

    private fun shownIn(list: String, row: String) = stage.onNodeWithTag(list).performScrollToNode(hasText(row))

    @Test
    fun aCardOpensToItsWholeTextAndItsSources() {
        val card = health.screen.plan.sections.orEmpty().flatMap { it.cards }.flatMap { it.suggestions }.first { it.id == "low-salt" }
        stage.show(HealthState.Shown(health))
        shownIn(HEALTH_LIST, card.title)
        stage.onAllNodesWithText(card.description).fetchSemanticsNodes().let { assertTrue("open before the tap", it.isEmpty()) }
        stage.onNodeWithText(card.title).performClick()
        for (words in listOfNotNull(card.description, card.reason) + card.references.orEmpty().map { it.label }) {
            stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.title))
            val node = stage.onNodeWithText(words).performScrollTo()
            node.assertIsDisplayed()
            if (card.references.orEmpty().any { it.label == words && isSourceLink(it.url) }) {
                assertEquals("Opens in your browser", node.fetchSemanticsNode().config[SemanticsActions.OnClick].label)
            }
        }
        stage.onNodeWithText(card.title).performScrollTo().performClick()
        stage.onAllNodesWithText(card.description).fetchSemanticsNodes().let { assertTrue("still open", it.isEmpty()) }
    }

    /** Through the app itself: its own model, engine and record, and the system's back. */
    @Test
    fun aMeasurePageHoldsEveryValueTheEngineSends() {
        val row = health.screen.myData.vitals.first { it.metric == "weight" }
        val read = checkNotNull(runBlocking { reader.measure(row) })
        val weight = hasContentDescription("Weight,", substring = true)
        stage.waitUntil(WAIT) { stage.onAllNodes(weight).fetchSemanticsNodes().isNotEmpty() }
        stage.onNode(weight).performClick()
        stage.waitUntil(WAIT) { (stage.activity.model.state.value.pages.lastOrNull() as? Page.Measure)?.read is Load.Shown && stage.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollToIndex)).fetchSemanticsNodes().size == 1 }
        val items = read.tiles.size + read.guides.size + 3 + if (read.due == null) 0 else 1
        val page = stage.scrollThrough(MEASURE_LIST, items)
        for (words in read.tiles.map { it.label } + read.guides.map { it.words } + "Unit") assertTrue(words, words in page)
        for (guide in read.guides) {
            shownIn(MEASURE_LIST, guide.words)
            assertEquals("Opens a short guide", stage.onNodeWithText(guide.words).fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        }
        stage.onNodeWithTag(MEASURE_LIST).performScrollToNode(hasText("Show All Data"))
        stage.onNodeWithText("Show All Data").performClick()
        stage.waitUntil(WAIT) { stage.onAllNodesWithTag(HISTORY_LIST).fetchSemanticsNodes().isNotEmpty() }
        stage.onNodeWithText("All Recorded Data").assertIsDisplayed()
        val seen = stage.scrollThrough(HISTORY_LIST, read.history.rows.size + 1)
        val values = read.history.rows.map { "${it.value} ${read.history.unit}" }
        assertEquals(values, seen.filter { it in values })

        stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        stage.waitUntil(WAIT) { stage.onAllNodesWithTag(MEASURE_LIST).fetchSemanticsNodes().isNotEmpty() }
        stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        stage.waitUntil(WAIT) { stage.onAllNodes(weight).fetchSemanticsNodes().isNotEmpty() }
    }

    /** Android recreates the activity for a turned phone or a new theme. */
    @Test
    fun aChartKeepsItsRangeWhenTheAppIsRecreated() {
        val weight = hasContentDescription("Weight,", substring = true)
        val month = hasContentDescription("Month") and hasClickAction()
        stage.waitUntil(WAIT) { stage.onAllNodes(weight).fetchSemanticsNodes().isNotEmpty() }
        stage.onNode(weight).performClick()
        stage.waitUntil(WAIT) { stage.onAllNodes(month).fetchSemanticsNodes().isNotEmpty() }
        stage.onNode(month).performScrollTo().assertIsNotSelected().performClick().assertIsSelected()
        stage.activityRule.scenario.recreate()
        stage.waitUntil(WAIT) { stage.onAllNodes(month).fetchSemanticsNodes().isNotEmpty() }
        stage.onNode(month).assertIsSelected()
    }

    @Test
    fun aRowReadsAsOneSentence() {
        stage.show(HealthState.Shown(health))
        val spoken = stage.onNodeWithText("Weight").fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)
        assertEquals(listOf("Weight, BMI 26.3 · Nov 2026, 81.4 kg, Previous reading 82.6"), spoken)
    }

    @Test
    fun textAtTwiceTheSizeIsNeverCut() {
        stage.show(HealthState.Shown(health), fontScale = 2f)
        stage.scrollThrough(HEALTH_LIST, health.lines.size, stage::assertNothingIsCut)
        val row = health.screen.myData.bloodTests.first { it.metric == "creatinine" }
        val read = checkNotNull(runBlocking { reader.measure(row) })
        stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(read)))), fontScale = 2f)
        stage.scrollThrough(MEASURE_LIST, read.tiles.size + read.guides.size + 3, stage::assertNothingIsCut)
        stage.show(HealthState.Shown(health, listOf(Page.AllData(row, Load.Shown(read)))), fontScale = 2f)
        stage.scrollThrough(HISTORY_LIST, read.history.rows.size + 1, stage::assertNothingIsCut)
        stage.show(HealthState.Shown(health, listOf(Page.Question(checkNotNull(health.screen.plan.questions).cards.first()))), fontScale = 2f)
        stage.assertNothingIsCut()
    }

    @Test
    fun everyBandIsTheEnginesColourInLightAndDark() {
        for (dark in listOf(false, true)) {
            stage.show(HealthState.Shown(health), dark = dark)
            health.lines.forEachIndexed { index, line ->
                val topic = (line.content as? Content.Heading)?.topic ?: return@forEachIndexed
                stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(index)
                stage.waitForIdle()
                val heading = stage.onNode(hasText(topic.title) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
                val drawn: Color = heading.captureToImage().toPixelMap()[0, 0]
                assertEquals("${topic.topic}, dark $dark", colourOf(if (dark) topic.band?.dark else topic.band?.light), drawn)
            }
        }
    }

    private companion object {
        const val WAIT = 20_000L
    }
}
