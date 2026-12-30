package com.drstanfield.healthroadmap.health

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.TextLayoutResult
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.MyData
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.ui.Dates
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import com.drstanfield.healthroadmap.ui.colourOf
import java.util.Locale
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC4. What is expected comes from the engine's answer, never from the screen's own lines. */
class HealthScreenTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    private val reader = runBlocking { openSample() }
    private val health = checkNotNull(runBlocking { reader.health() })

    @After
    fun leave() = reader.close()

    private fun shownIn(list: String, row: String) = stage.onNodeWithTag(list).performScrollToNode(hasText(row))

    private fun measured(field: FormField, data: MyData): String? {
        val row = data.psa.takeIf { (field as? FormField.Measurement)?.metric == it.metric }
        return row?.latest?.let { "${row.label} ${it.value} ${row.unit} · ${Dates(Locale.getDefault()).month(it.day)}" }
    }

    /** The engine's words from the vitals to the last supplement, topic by topic. */
    private fun expected(screen: ScreenAnswer): List<String> {
        val data = screen.myData
        val questions = screen.plan.questions?.cards.orEmpty().associate { it.id to it.label }
        val names = (data.vitals + data.bloodTests + data.labTests.orEmpty()).associate { (it.series?.let { s -> "$s:" }.orEmpty() + it.metric) to it.label } +
            screen.plan.tiles.orEmpty().associate { it.key to it.label }
        return data.vitals.map { it.label } + data.topicLabels.orEmpty().flatMap { topic ->
            val placed = screen.plan.questions?.topics?.get(topic.topic)
            val rows = when (topic.topic) {
                "cholesterol" -> data.planRows?.cholesterol.orEmpty().map(names::getValue)
                "bloodTests" -> (data.bloodTests + data.labTests.orEmpty()).map { it.label }
                "screening" -> data.screenings.flatMap { section -> section.groups.flatMap { group -> listOf(group.title) + group.fields.mapNotNull { measured(it, data) } } + section.intro }
                "supplements" -> data.supplements.list?.rows.orEmpty().map { it.title } + data.supplements.active.map { it.name }
                else -> emptyList()
            }
            val cards = screen.plan.topics?.sections.orEmpty().filter { it.topic == topic.topic && topic.topic != "supplements" }.flatMap { it.cards }.flatMap { it.suggestions }.map { it.title }
            val medicines = data.medicines.orEmpty().filter { it.topic == topic.topic }.flatMap { listOfNotNull(it.label, it.summary) }
            val body = rows + placed?.underRows.orEmpty().map(questions::getValue) + cards + medicines + placed?.last.orEmpty().map(questions::getValue)
            if (body.isEmpty()) body else listOf(topic.title) + body
        }
    }

    @Test
    fun everyTopicAndRowTheEngineSendsIsOnScreenInOrder() {
        stage.show(HealthState.Shown(health))
        val seen = stage.scrollThrough(HEALTH_LIST, health.lines.size)
        var from = 0
        for (words in expected(health.screen)) {
            val at = seen.drop(from).indexOf(words)
            assertTrue("$words is missing or out of order", at >= 0)
            from += at + 1
        }
    }

    @Test
    fun aCardOpensToItsWholeTextAndItsSources() {
        val card = health.screen.plan.topics?.sections.orEmpty().flatMap { it.cards }.flatMap { it.suggestions }.first { it.id == "low-salt" }
        stage.show(HealthState.Shown(health))
        shownIn(HEALTH_LIST, card.title)
        stage.onAllNodesWithText(card.description).fetchSemanticsNodes().let { assertTrue("open before the tap", it.isEmpty()) }
        stage.onNodeWithText(card.title).performClick()
        for (words in listOfNotNull(card.description, card.reason) + card.references.orEmpty().map { it.label }) {
            stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.title))
            stage.onNodeWithText(words).performScrollTo().assertIsDisplayed()
        }
        stage.onNodeWithText(card.title).performScrollTo().performClick()
        stage.onAllNodesWithText(card.description).fetchSemanticsNodes().let { assertTrue("still open", it.isEmpty()) }
    }

    /** Through the app itself: its own model, engine and record, and the system's back. */
    @Test
    fun aMeasurePageHoldsEveryValueTheEngineSends() {
        val row = health.screen.myData.vitals.first { it.metric == "weight" }
        val read = checkNotNull(runBlocking { reader.measure(row, health.screen) })
        val weight = hasContentDescription("Weight,", substring = true)
        stage.waitUntil(WAIT) { stage.onAllNodes(weight).fetchSemanticsNodes().isNotEmpty() }
        stage.onNode(weight).performClick()
        stage.waitUntil(WAIT) { stage.onAllNodesWithText("Loading").fetchSemanticsNodes().isEmpty() && stage.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollToIndex)).fetchSemanticsNodes().size == 1 }
        val items = read.history.rows.size + read.tiles.size + read.guides.size + 1 + if (read.due == null) 0 else 1
        val seen = stage.scrollThrough(HISTORY_LIST, items)
        val values = read.history.rows.map { "${it.value} ${read.history.unit}" }
        assertEquals(values, seen.filter { it in values })

        stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        stage.waitUntil(WAIT) { stage.onAllNodes(weight).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun aRowReadsAsOneSentence() {
        stage.show(HealthState.Shown(health))
        val spoken = stage.onNodeWithText("Weight").fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)
        assertEquals(listOf("Weight, BMI 26.3 · Nov 2026, 81.4 kg, Previous reading 82.6"), spoken)
    }

    @Test
    fun textAtTwiceTheSizeIsNeverCut() {
        val screen = stage.activity.resources.displayMetrics.widthPixels
        val whole = {
            for (node in stage.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()) {
                val laid = mutableListOf<TextLayoutResult>()
                node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(laid)
                val words = node.config.getOrNull(SemanticsProperties.Text)
                val sideways = generateSequence(node) { it.parent }.any { SemanticsProperties.HorizontalScrollAxisRange in it.config }
                val right = node.positionInRoot.x + node.size.width
                assertTrue("$words runs off the side", sideways || (node.positionInRoot.x >= 0 && right <= screen))
                for (text in laid) {
                    val widest = (0 until text.lineCount).maxOf { text.getLineRight(it) - text.getLineLeft(it) }
                    assertTrue("$words is wider than its place", widest <= node.size.width + 1)
                    assertTrue("$words is taller than its place", text.multiParagraph.height <= node.size.height + 1)
                    assertTrue("$words is shortened", (0 until text.lineCount).none { text.isLineEllipsized(it) })
                }
                for (text in laid) for (line in 0 until text.lineCount - 1) {
                    val end = text.getLineEnd(line)
                    val inside = text.layoutInput.text.text
                    assertTrue("$words breaks inside a word", end >= inside.length || !inside[end - 1].isLetter() || !inside[end].isLetter())
                }
            }
        }
        stage.show(HealthState.Shown(health), fontScale = 2f)
        stage.scrollThrough(HEALTH_LIST, health.lines.size, whole)
        val row = health.screen.myData.bloodTests.first { it.metric == "creatinine" }
        val read = checkNotNull(runBlocking { reader.measure(row, health.screen) })
        stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(read)))), fontScale = 2f)
        stage.scrollThrough(HISTORY_LIST, read.history.rows.size, whole)
        stage.show(HealthState.Shown(health, listOf(Page.Question(checkNotNull(health.screen.plan.questions).cards.first()))), fontScale = 2f)
        whole()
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
