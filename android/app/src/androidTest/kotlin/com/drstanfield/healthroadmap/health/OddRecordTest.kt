package com.drstanfield.healthroadmap.health

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HISTORY_LIST
import com.drstanfield.healthroadmap.ui.colours
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC4 on the sample record with a mistake, a waist no plan accepts, a "<5" and an entry nobody can read. */
class OddRecordTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    private val reader = runBlocking { openSample(odd(appText("sample-record.json"))) }
    private val health = checkNotNull(runBlocking { reader.health() })
    private val quiet = colours(false).onSurfaceVariant

    @After
    fun leave() = reader.close()

    private fun openPage(metric: String): MeasureRead {
        val row = health.screen.myData.rows.first { it.metric == metric }
        val read = checkNotNull(runBlocking { reader.measure(row, health.screen) })
        stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(read)))))
        return read
    }

    private fun styleOf(words: String): TextStyle {
        stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText(words))
        val laid = mutableListOf<TextLayoutResult>()
        stage.onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(laid)
        return laid.single().layoutInput.style
    }

    private fun charted(read: MeasureRead) = checkNotNull(read.chart).lines.single()

    @Test
    fun aMistakeIsStruckThroughAndOffTheChart() {
        val read = openPage("weight")
        assertEquals(TextDecoration.LineThrough, styleOf("814.0 kg").textDecoration)
        assertEquals(quiet, styleOf("814.0 kg").color)
        assertEquals(FontWeight.SemiBold, styleOf("81.4 kg").fontWeight)
        assertEquals(listOf(84.2, 82.6, 81.4), charted(read).map { it.value })
        val said = stage.onNodeWithTag(HISTORY_LIST).performScrollToNode(hasText("814.0 kg")).run {
            stage.onNode(hasText("814.0 kg")).fetchSemanticsNode().config
        }
        assertFalse("TalkBack reads a code", SemanticsProperties.StateDescription in said)
    }

    @Test
    fun aValueThePlanDoesNotUseIsQuietAndOffTheChart() {
        val read = openPage("waist")
        assertTrue(read.history.excluded)
        assertEquals(quiet, styleOf("900").color)
        assertEquals(quiet, styleOf("900 cm").color)
        assertEquals(FontWeight.Normal, styleOf("900 cm").fontWeight)
        assertEquals(FontWeight.SemiBold, styleOf("92 cm").fontWeight)
        assertEquals(listOf(95.0, 92.0), charted(read).map { it.value })
    }

    @Test
    fun aLimitKeepsItsSignAndIsAHollowPoint() {
        val read = openPage("ferritin")
        assertEquals(FontWeight.SemiBold, styleOf("< 5 µg/L").fontWeight)
        assertEquals(listOf(140.0 to false, 5.0 to true), charted(read).map { it.value to it.limit })
    }

    @Test
    fun whatCouldNotBeReadIsSaidAtTheTop() {
        stage.show(HealthState.Shown(health))
        stage.onNodeWithText(checkNotNull(health.screen.myData.unreadableNote)).fetchSemanticsNode()
    }

    @Test
    fun aScreeningWithNothingInsideDoesNotOpen() {
        stage.show(HealthState.Shown(health))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Lung"))
        assertFalse(SemanticsActions.OnClick in stage.onNodeWithText("Lung").fetchSemanticsNode().config)
    }

    @Test
    fun theProstateRowOpensToThePsaAndItsPage() {
        stage.show(HealthState.Shown(health))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Prostate"))
        stage.onNodeWithText("Prostate").performClick()
        val psa = health.screen.myData.psa
        val row = hasContentDescription("${psa.label},", substring = true)
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasAnyDescendant(row) or row)
        stage.onNode(row).performClick()
        stage.waitForIdle()
        assertTrue(stage.onAllNodesWithText("Prostate").fetchSemanticsNodes().isEmpty())
        stage.onNodeWithText(psa.label).fetchSemanticsNode()
    }
}
