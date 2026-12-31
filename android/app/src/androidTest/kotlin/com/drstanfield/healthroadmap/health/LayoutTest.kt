package com.drstanfield.healthroadmap.health

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC4. Every line of the engine's layout is drawn once, in its order, and opens what the layout names. */
class LayoutTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    private val sample = appText("sample-record.json")
    private fun healthOf(record: String): Health = runBlocking { openSample(record).use { checkNotNull(it.health()) } }

    private fun assertDrawn(record: String, dark: Boolean = false) {
        val health = healthOf(record)
        stage.show(HealthState.Shown(health), dark = dark)
        val seen = stage.textOf(health)
        val expected = wordsOf(health.screen)
        val names = expected.map { it.name }.toSet()
        val places = seen.indices.filter { seen[it] in names }
        assertEquals(expected.map { it.name }, places.map(seen::get))
        expected.forEachIndexed { index, line ->
            val near = seen.subList(if (index == 0) 0 else places[index - 1] + 1, places.getOrElse(index + 1) { seen.size }).joinToString("\n")
            for (words in line.more) assertTrue("${line.name} lacks $words", words in near)
        }
    }

    @Test
    fun theSampleRecordIsDrawnLineForLine() = assertDrawn(sample)

    @Test
    fun theOddRecordIsDrawnLineForLineInTheDark() = assertDrawn(odd(sample), dark = true)

    @Test
    fun anEmptyRecordIsDrawnLineForLine() = assertDrawn(empty(sample))

    @Test
    fun theOddAndEmptyRecordsAreWholeAtTwiceTheSize() {
        for (record in listOf(odd(sample), empty(sample))) {
            val health = healthOf(record)
            stage.show(HealthState.Shown(health), dark = true, fontScale = 2f)
            stage.scrollThrough(HEALTH_LIST, health.lines.size, stage::assertNothingIsCut)
        }
    }

    /** The page each line of a measure, question or screening opens, in the layout's order. */
    private fun pages(health: Health) = checkNotNull(health.screen.layout).topics.flatMap { it.groups }.flatMap { it.lines }.mapNotNull {
        when (it) {
            is HealthLayoutLine.Row -> "measure.${it.id}"
            is HealthLayoutLine.Derived -> "measure.${it.opens}"
            is HealthLayoutLine.Question -> "question.${it.id}"
            is HealthLayoutLine.Screening -> "screening.${it.id}"
            else -> null
        }
    }

    @Test
    fun aTapOpensThePageTheLayoutNames() {
        val health = healthOf(sample)
        val opened = health.lines.indices.filter { health.lines[it].content.run { this is Content.Value || this is Content.Question || this is Content.Screening } }.map { index ->
            val state = stage.show(HealthState.Shown(health))
            stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(index)
            val words = when (val content = health.lines[index].content) {
                is Content.Value -> content.reading.label
                is Content.Question -> content.card.label
                is Content.Screening -> content.line.title
                else -> error("no page")
            }
            stage.onAllNodes(hasText(words) and hasClickAction())[0].performClick()
            stage.waitForIdle()
            (state() as HealthState.Shown).pages.single().key
        }
        assertEquals(pages(health), opened)
    }

    @Test
    fun aCardsQuestionOpensFromInsideIt() {
        val health = healthOf(sample)
        val line = checkNotNull(health.screen.layout).topics.flatMap { it.groups }.flatMap { it.lines }.filterIsInstance<HealthLayoutLine.Suggestion>().first { it.question != null }
        val card = health.lines.map { it.content }.filterIsInstance<Content.Card>().first { it.suggestion.id == line.id }
        val state = stage.show(HealthState.Shown(health))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.suggestion.title))
        stage.onNodeWithText(card.suggestion.title).performClick()
        val question = hasText(checkNotNull(card.question).label) and hasClickAction()
        stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(health.lines.indexOfFirst { it.content == card })
        repeat(6) {
            if (stage.onAllNodes(question).fetchSemanticsNodes().none { it.boundsInRoot.height > 0 }) stage.swipeUp(HEALTH_LIST)
        }
        stage.onNode(question).performClick()
        stage.waitForIdle()
        assertEquals("question.${line.question}", (state() as HealthState.Shown).pages.single().key)
    }

    @Test
    fun theTopOfThePageJumpsToWhatItNames() {
        val health = healthOf(sample)
        val screen = health.screen
        val labels = screen.myData.topicLabels.orEmpty().associateBy { it.topic }
        val due = checkNotNull(screen.myData.firstDue)
        val group = checkNotNull(screen.layout).topics.flatMap { it.groups }.flatMap { it.lines }.filterIsInstance<HealthLayoutLine.Screening>().single { it.id == due.id }
        stage.show(HealthState.Shown(health))
        stage.onNodeWithText(due.text).performClick()
        stage.waitForIdle()
        stage.onNodeWithText(group.title).assertIsDisplayed()
        for (topic in screen.layout?.shortcuts.orEmpty().map(labels::getValue)) {
            stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(0)
            stage.onNode(hasText(topic.shortcut) and hasClickAction()).performClick()
            stage.waitForIdle()
            stage.onNode(hasText(topic.title) and SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)).assertIsDisplayed()
        }
    }

    @Test
    fun whatThisAppCannotAddYetIsDrawnOff() {
        val screen = healthOf(sample).screen
        val later = HealthLayoutLine.Action("addLater", "Add something later")
        val layout = checkNotNull(screen.layout).run { copy(topics = topics.map { topic -> topic.copy(groups = topic.groups.map { group -> group.copy(lines = group.lines.map { if (it is HealthLayoutLine.Action && it.id == "addBloodTest") later else it }) }) }) }
        stage.show(HealthState.Shown(checkNotNull(healthOf(screen.copy(layout = layout)))))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(later.label))
        stage.onNodeWithText(later.label).assertIsNotEnabled()
    }
}
