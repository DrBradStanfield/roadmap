package com.drstanfield.healthroadmap.health

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import com.drstanfield.healthroadmap.ui.ChartCard
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.MEASURE_LIST
import com.drstanfield.healthroadmap.ui.colourOf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC4: the large blood pressure card, a badge with its word, and a measure's chart, over the real engine. */
class ChartCardTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    private val sample = appText("sample-record.json")
    private val chart = SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)

    private fun showHealth(record: String, dark: Boolean = false, fontScale: Float = 1f): () -> HealthState {
        val health = runBlocking { openSample(record).use { checkNotNull(it.health()) } }
        return stage.show(HealthState.Shown(health), dark, fontScale)
    }

    private fun showPage(metric: String, record: String = sample, dark: Boolean = false, fontScale: Float = 1f): MeasureRead = runBlocking {
        openSample(record).use { reader ->
            val health = checkNotNull(reader.health())
            val row = health.screen.myData.rows.first { it.metric == metric }
            checkNotNull(reader.measure(row)).also { stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(it)))), dark, fontScale) }
        }
    }

    /** US-83 AC31 */
    @Test
    fun largeTitleHasTheRowToItself() {
        showHealth(sample, fontScale = 2f)
        val title = stage.onNodeWithText("My health").fetchSemanticsNode().boundsInRoot
        val button = stage.onNode(hasContentDescription("Settings")).fetchSemanticsNode().boundsInRoot
        assertTrue(button.top >= title.bottom)
    }

    /** US-83 AC29 */
    @Test
    fun changingRangeTicksOnceAndReselectingDoesNothing() {
        val read = showPage("weight")
        val view = mutableStateOf(ChartView())
        val words = QuestionWords.read(appText("shared-constants.json"))
        val colours = tints
        val touches = mutableListOf<HapticFeedbackType>()
        val touch = object : HapticFeedback {
            override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
                touches.add(hapticFeedbackType)
            }
        }
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalHapticFeedback provides touch) {
                    RoadmapTheme {
                        ChartCard(read, view.value, colours, words) { event ->
                            view.value = ChartWindow(checkNotNull(read.chart), view.value).on(event)
                        }
                    }
                }
            }
        }
        range("Month").assertIsNotSelected().performClick()
        range("Month").assertIsSelected().performClick()
        stage.waitForIdle()
        assertEquals(listOf(HapticFeedbackType.SegmentTick), touches)
    }

    private fun pressures(vararg more: Pair<String, Int>, day: String = "2026-12-20", without: Boolean = false) =
        measured(sample, *more.map { (metric, value) -> Measured(metric, day, value) }.toTypedArray(), dropPressure = without)

    private fun spokenPressure(): String {
        val row = hasContentDescription("Blood pressure,", substring = true) and hasClickAction()
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(row)
        return stage.onNode(row).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single()
    }

    @Test
    fun theLargeCardIsReadAsTheIPhoneReadsItAndOpensItsPage() {
        val state = showHealth(sample)
        assertEquals("Blood pressure, Nov 20, 2026, 124/79, previous 131/84, mmHg", spokenPressure())
        stage.onNode(hasContentDescription("Blood pressure,", substring = true) and hasClickAction()).performClick()
        val page = (state() as HealthState.Shown).pages.single() as Page.Measure
        assertEquals("blood_pressure", page.row.metric)
    }

    @Test
    fun theLargeCardNeedsBothNumbers() {
        showHealth(pressures("systolic_bp" to 126))
        assertEquals("half a pressure is not the latest", "Blood pressure, Nov 20, 2026, 124/79, previous 131/84, mmHg", spokenPressure())
        showHealth(pressures("systolic_bp" to 500, "diastolic_bp" to 79))
        assertEquals("Blood pressure, Dec 20, 2026, 500/79, previous 124/79, mmHg", spokenPressure())
        for (none in listOf(pressures(without = true), pressures("systolic_bp" to 126, without = true))) {
            showHealth(none)
            stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasContentDescription("Blood pressure, ", substring = true))
            assertEquals("Blood pressure, No value yet, add one", spokenPressure())
        }
        showHealth(pressures("systolic_bp" to 126, "diastolic_bp" to 81, without = true))
        assertEquals("one has no previous", "Blood pressure, Dec 20, 2026, 126/81, mmHg", spokenPressure())
    }

    @Test
    fun aBadgeHasItsWordBesideIt() {
        val health = runBlocking { openSample().use { checkNotNull(it.health()) } }
        for (scale in listOf(1f, 2f)) {
            val badged = badged(health)
            stage.show(HealthState.Shown(badged), fontScale = scale)
            val at = badged.lines.indexOfFirst { it.badge != null }
            stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(at)
            stage.onNode(hasText("Blood Pressure") and hasText("Next step") and SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)).fetchSemanticsNode()
            stage.assertNothingIsCut()
        }
    }

    private fun saysNow() = stage.onNode(chart).fetchSemanticsNode().config[SemanticsProperties.StateDescription]

    private fun step(by: Float) = stage.onNode(chart).run {
        val at = fetchSemanticsNode().config[SemanticsProperties.ProgressBarRangeInfo].current
        performSemanticsAction(SemanticsActions.SetProgress) { it(at + by) }
        stage.waitForIdle()
    }

    /** A finger rests `at` this part of the chart's width: the value shown over it, and null for none. */
    private fun held(at: Float, vararg values: String): String? {
        stage.onNode(chart).performTouchInput { down(Offset(width * at, height / 2f)) }
        stage.mainClock.advanceTimeBy(1_000)
        stage.waitForIdle()
        val texts = stage.onNodeWithTag(MEASURE_LIST, useUnmergedTree = true).fetchSemanticsNode().let(::textsOf)
        stage.onNode(chart).performTouchInput { up() }
        stage.waitForIdle()
        val at0 = texts.indexOf("Latest")
        return texts.subList(at0 + 4, texts.size).takeWhile { it != "Unit" }.firstOrNull { it in values }
    }

    private fun textsOf(node: androidx.compose.ui.semantics.SemanticsNode): List<String> =
        (if (SemanticsProperties.Text in node.config) node.config[SemanticsProperties.Text].map { it.text } else emptyList()) + node.children.flatMap(::textsOf)

    private val weights = arrayOf("81.4", "82.6", "84.2")
    private fun range(words: String) = stage.onNode(hasContentDescription(words) and hasClickAction())

    @Test
    fun eachRangeHoldsItsOwnDaysAndASwipeMovesIt() {
        showPage("weight")
        range("Year").assertIsSelected()
        assertEquals("82.6", held(0.55f, *weights))
        range("Week").performClick()
        range("Week").assertIsSelected()
        range("Year").assertIsNotSelected()
        assertEquals("the nearest in view, however far", "81.4", held(0.05f, *weights))
        range("Six months").performClick()
        assertEquals("82.6", held(0.1f, *weights))
        stage.onNode(chart).performTouchInput { swipeRight() }
        stage.waitForIdle()
        assertEquals("84.2", held(0.05f, *weights))
        stage.onNode(chart).performTouchInput { swipeLeft() }
        stage.waitForIdle()
        assertEquals("81.4", held(0.88f, *weights))
        range("Month").performClick()
        repeat(2) { stage.onNode(chart).performTouchInput { swipeRight() } }
        stage.waitForIdle()
        assertNull("a month with none", held(0.5f, *weights))
        stage.onNodeWithText("Latest").fetchSemanticsNode()
    }

    @Test
    fun theRangeAndPlaceStayWhenThePageScrolls() {
        val read = showPage("weight")
        range("Six months").performClick()
        stage.onNode(chart).performTouchInput { swipeRight() }
        stage.onNodeWithTag(MEASURE_LIST).performScrollToIndex(read.tiles.size + read.guides.size + 2)
        stage.waitForIdle()
        stage.onNodeWithTag(MEASURE_LIST).performScrollToIndex(0)
        range("Six months").assertIsSelected()
        assertEquals("84.2", held(0.05f, *weights))
    }

    @Test
    fun talkBackReadsEveryDrawnValueInTurn() {
        showPage("weight", odd(sample))
        assertEquals("Weight", stage.onNode(chart).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single())
        assertEquals(ProgressBarRangeInfo(2f, 0f..2f, 1), stage.onNode(chart).fetchSemanticsNode().config[SemanticsProperties.ProgressBarRangeInfo])
        val said = mutableListOf(saysNow())
        repeat(3) { step(-0.1f); said += saysNow() }
        assertEquals("a mistake is not read", listOf("Nov 20, 2026, 81.4 kg", "Jul 2, 2026, 82.6 kg", "Mar 14, 2026, 84.2 kg", "Mar 14, 2026, 84.2 kg"), said)
        step(0.1f)
        assertEquals("Jul 2, 2026, 82.6 kg", saysNow())
        showPage("ferritin", odd(sample))
        assertTrue(saysNow(), saysNow().endsWith("< 5 µg/L"))
        showPage("waist", odd(sample))
        assertEquals("a value the plan does not use", "Dec 1, 2026, 900 cm", saysNow())
        showPage("blood_pressure")
        assertEquals("Nov 20, 2026, 124/79 mmHg", saysNow())
    }

    @Test
    fun theChartsNumbersAreInTheUnitsShown() {
        val read = showPage("weight", sample.replace(Regex("\"unitSystem\"\\s*:\\s*\"\\w+\""), "\"unitSystem\":\"conventional\""))
        assertTrue(read.history.unit, read.history.unit == "lbs" && saysNow().endsWith("${read.history.rows.first().value} lbs"))
        assertEquals(read.history.rows.map { it.number }.reversed(), checkNotNull(read.chart).lines.single().map { it.value })
    }

    @Test
    fun oneValueSaysSoAndHasNoRanges() {
        val read = showPage("blood_pressure", pressures("systolic_bp" to 126, "diastolic_bp" to 81, without = true))
        stage.onNodeWithText(checkNotNull(read.history.singleReadingLine)).fetchSemanticsNode()
        assertTrue(stage.onAllNodes(chart).fetchSemanticsNodes().isEmpty())
        assertTrue(stage.onAllNodes(hasContentDescription("Week")).fetchSemanticsNodes().isEmpty())
        showPage("blood_pressure", pressures("systolic_bp" to 126, "diastolic_bp" to 81, "systolic_bp" to 128, "diastolic_bp" to 82, without = true))
        stage.assertNothingIsCut()
    }

    @Test
    fun linesAreTheIPhonesColoursInLightAndDark() {
        for (dark in listOf(false, true)) {
            for ((metric, read) in listOf("weight", "blood_pressure").map { it to showPage(it, dark = dark) }) {
                val wanted = colourOf(tints.line(read.row, dark))
                showPage(metric, dark = dark)
                assertTrue("$metric, dark $dark", wanted in stage.onNode(chart).captureToImage().toPixelMap().run { (0 until width).flatMap { x -> (0 until height).map { y -> get(x, y) } } }.toSet<Color?>())
            }
        }
    }

    @Test
    fun aChartAtTwiceTheSizeIsWhole() {
        for (metric in listOf("weight", "blood_pressure", "ferritin")) {
            showPage(metric, odd(sample), dark = true, fontScale = 2f)
            stage.assertNothingIsCut()
        }
    }
}
