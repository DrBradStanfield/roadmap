package com.drstanfield.healthroadmap.figures

import androidx.activity.compose.setContent
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.ui.Explanation
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performSemanticsAction
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.CardFigure
import com.drstanfield.healthroadmap.bridge.LibraryBlock
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryReadingPiece
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.GuideRead
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.Stage
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.openChanged
import com.drstanfield.healthroadmap.health.openSample
import com.drstanfield.healthroadmap.health.show
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

private val DRAWING = hasContentDescription("Illustration")
private const val PAUSE = "Pause the animation"

/** What the real engine answers, and the app's own pages over it. */
private class Library(private val stage: Stage) {
    lateinit var health: Health
    val guides = mutableMapOf<String, GuideRead>()
    val figures = mutableMapOf<LibraryFigureKey, Figure>()

    init {
        runBlocking {
            openSample().use { sample ->
                health = checkNotNull(sample.health())
                for (id in listOf("weight-waist", "blood-pressure", "cholesterol-apob")) guides[id] = checkNotNull(sample.guide(link(id)))
                for (key in LibraryFigureKey.KNOWN) figures[key] = checkNotNull(sample.figure(key))
            }
        }
    }

    private fun link(id: String) = LibraryLink(id = id, title = id)

    fun guide(id: String, read: GuideRead = guides.getValue(id), dark: Boolean = false, fontScale: Float = 1f) =
        stage.show(HealthState.Shown(health, listOf(Page.Guide(link(id), read = Load.Shown(read)))), dark, fontScale)

    val card: Content.Card = health.lines.map { it.content }.filterIsInstance<Content.Card>().first { it.suggestion.figure != null }
    val figure: CardFigure = checkNotNull(card.suggestion.figure)

    /** My health with its first card that has a drawing open. */
    fun card(card: Content.Card = this.card, dark: Boolean = false, fontScale: Float = 1f, draws: Boolean = true) {
        val lines = health.lines.map { if (it.content == this.card) it.copy(content = card) else it }
        stage.show(HealthState.Shown(Health(health.screen, lines)), dark, fontScale) { if (draws) figures[it] else null }
        stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(lines.indexOfFirst { it.content == card })
        // A page drawn again over itself keeps its open cards.
        if (stage.steps().isEmpty()) stage.onNodeWithText(card.suggestion.title).performClick()
        stage.waitForIdle()
    }
}

private fun Stage.steps(): List<SemanticsNode> = onAllNodes(hasContentDescription("Step ", substring = true)).fetchSemanticsNodes()
private fun Stage.marked(): List<Int> = steps().mapIndexedNotNull { index, node -> index.takeIf { node.config.getOrNull(SemanticsProperties.Selected) == true } }
private fun Stage.drawing() = onAllNodes(DRAWING)[0]
private fun Stage.picture() = drawing().captureToImage().asAndroidBitmap().let { b -> IntArray(b.width * b.height).also { b.getPixels(it, 0, b.width, 0, 0, b.width, b.height) }.toList() }
private fun SemanticsNode.press() = config.getOrNull(SemanticsActions.OnClick)?.label
private fun Stage.state() = drawing().fetchSemanticsNode().config.getOrNull(SemanticsProperties.StateDescription)

/** US-77 AC31, AC36, AC43, AC53 and AC54 on Android, over the real engine. The test's own clock drives the drawing. */
class FigureStageTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    private val library by lazy { Library(stage) }
    private val ends = lazy { library.guides.getValue("weight-waist").figures.getValue(LibraryFigureKey("waistMeasuring")).scene }

    private fun pass(ms: Long) {
        stage.mainClock.advanceTimeBy(ms)
        stage.waitForIdle()
    }

    private fun scroll(by: Float) {
        stage.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
        pass(1_000)
    }

    /** The page is up and its drawing about to play. */
    private fun atTheStart(id: String = "weight-waist") {
        library.guides
        stage.mainClock.autoAdvance = false
        library.guide(id)
        stage.mainClock.advanceTimeBy(1_000)
    }

    @Test
    fun theStepsAreMarkedAsTheyAreDrawnAndTheDrawingLoops() {
        val scene = ends.value
        atTheStart()
        val seen = mutableListOf<Int?>()
        repeat(((scene.duration + 2) * 10 * 2.2).toInt()) {
            pass(100)
            stage.marked().singleOrNull().let { if (seen.isEmpty() || seen.last() != it) seen += it }
        }
        val each = scene.segmentEnds.indices.toList()
        assertEquals("every step in turn, a rest with none marked, and again", each + null + each + null, seen.take(2 * each.size + 2))
    }

    @Test
    fun aTapStopsTheDrawingOnItsLastFrameAndTheNextStartsItAfresh() {
        atTheStart()
        assertEquals(listOf(0), stage.marked())
        assertEquals(PAUSE, stage.drawing().fetchSemanticsNode().press())
        assertNull(stage.state())
        stage.drawing().performClick()
        pass(500)
        assertEquals("Paused" to emptyList<Int>(), stage.state() to stage.marked())
        assertNull("it is still, so a tap pauses nothing", stage.drawing().fetchSemanticsNode().press())
        val last = stage.picture()
        pass(20_000)
        assertEquals("it moved", last, stage.picture())
        stage.drawing().performClick()
        pass(400)
        assertEquals(null to listOf(0), stage.state() to stage.marked())
    }

    @Test
    fun aStepShowsItsMomentAndASecondTapPlaysAgain() {
        atTheStart()
        pass(500)
        val step = { stage.onNode(hasContentDescription("Step 2, ", substring = true)).performClick() }
        assertEquals("Show this step in the illustration", stage.steps()[1].press())
        step()
        pass(1_000)
        assertEquals(listOf(1), stage.marked())
        val shown = stage.picture()
        pass(20_000)
        assertEquals("a chosen step stays", listOf(1) to shown, stage.marked() to stage.picture())
        step()
        pass(400)
        assertEquals("a second tap plays from the start", listOf(0), stage.marked())
    }

    @Test
    fun aDrawingThatLeavesTheScreenStopsAndComesBackAfresh() {
        atTheStart()
        pass(6_000)
        assertTrue("it is past its first step", stage.marked() != listOf(0))
        scroll(100_000f)
        assertTrue("the drawing is still in view", stage.drawing().fetchSemanticsNode().boundsInWindow.run { height == 0f })
        assertEquals("away, nothing is drawn", emptyList<Int>(), stage.marked())
        pass(20_000)
        assertEquals(emptyList<Int>(), stage.marked())
        scroll(-100_000f)
        assertEquals(listOf(0), stage.marked())
    }

    @Test
    fun aCardHoldsItsStepsItsDrawingAndItsKeyInThatOrder() {
        for (scale in listOf(1f, 2f)) {
            library.card(fontScale = scale)
            val tops = listOf(stage.steps().last(), stage.onNode(DRAWING).fetchSemanticsNode(), stage.onNode(hasContentDescription(library.figure.legendLabel)).fetchSemanticsNode()).map { it.positionInRoot.y }
            assertEquals(tops.sorted(), tops)
            assertEquals(library.figure.steps.mapIndexed { i, step -> "Step ${i + 1}, $step" }, stage.steps().map { it.config[SemanticsProperties.ContentDescription].single() })
            for (mark in library.figure.legend) stage.onNodeWithText(mark.label).fetchSemanticsNode()
            stage.onNode(DRAWING).performScrollTo()
            stage.assertNothingIsCut()
            stage.onNodeWithText(library.figure.legend.last().label).performScrollTo()
            stage.assertNothingIsCut()
        }
    }

    @Test
    fun aKeysMarksAreTheDrawingsColoursInLightAndDark() {
        for (dark in listOf(false, true)) {
            library.card(dark = dark)
            val figure = library.figures.getValue(library.figure.figure)
            stage.onNodeWithText(library.figure.legend.last().label).performScrollTo()
            val drawn = stage.onNode(hasContentDescription(library.figure.legendLabel)).captureToImage().toPixelMap()
            val colours = (0 until drawn.width).flatMap { x -> (0 until drawn.height).map { y -> drawn[x, y] } }.toSet()
            for (mark in library.figure.legend.filter { it.fill.opacity == null }) assertTrue("${mark.label}, dark $dark", figure.colour(mark.fill.colour, Shade(dark, false)) in colours)
            stage.onNode(DRAWING).performScrollTo()
            val ground = stage.onNode(DRAWING).captureToImage().toPixelMap().run { get(width / 2, 0) }
            assertEquals("dark $dark", figure.ground(Shade(dark, false)).first().red, ground.red, 0.02f)
        }
    }

    /** A drawing or a shape from a later engine. */
    @Test
    fun aCardWhoseDrawingCannotBeReadKeepsItsWords() {
        library.card(draws = false)
        assertEquals(library.figure.steps.size, stage.steps().size)
        assertTrue("with no drawing a step does nothing", stage.steps().all { it.press() == null && SemanticsActions.OnClick !in it.config })
        assertTrue(stage.onAllNodes(DRAWING).fetchSemanticsNodes().isEmpty())
        for (mark in library.figure.legend) assertTrue(stage.onAllNodesWithText(mark.label).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun aGuideWhoseDrawingCannotBeReadKeepsItsWords() {
        val read = library.guides.getValue("weight-waist")
        library.guide("weight-waist", GuideRead(read.page, read.reading, emptyMap()))
        assertTrue(stage.onAllNodes(DRAWING).fetchSemanticsNodes().isEmpty())
        val list = read.reading.sections.first { it.figure != null }.pieces.filterIsInstance<LibraryReadingPiece.List>().first { it.tiesFigure == true }
        assertEquals(list.items.size, stage.steps().size)
        for (section in read.reading.sections) stage.onNodeWithText(section.heading).fetchSemanticsNode()
    }

    /** Over an engine that answers with a kind this app does not know. */
    private fun guideOf(door: String, change: String): GuideRead = runBlocking {
        openChanged(door, change).use { sample ->
            checkNotNull(sample.health())
            checkNotNull(sample.guide(LibraryLink(id = "weight-waist", title = "")))
        }
    }

    @Test
    fun aKindFromALaterEngineIsPassedOverAndTheWordsStay() {
        val known = library.guides.getValue("weight-waist")
        val piece = guideOf("libraryReadingJson", "o=>{o.sections[0].pieces.unshift({kind:'hologram',text:'?'})}")
        val block = guideOf("libraryPageJson", "o=>{o.sections[0].blocks.unshift({kind:'hologram',text:'?'})}")
        val shape = guideOf("libraryFigureJson", "o=>{o.scene.layers[0].shapes[0].kind='hologram'}")
        assertEquals(known.reading, block.reading)
        assertEquals(known.reading, shape.reading)
        assertEquals("a shape", emptySet<LibraryFigureKey>(), shape.figures.keys)
        assertEquals("the page's own words", known.page.sections.map { it.heading }, piece.reading.sections.map { it.heading })
        assertEquals(known.page.sections.map { it.blocks.size }, piece.reading.sections.map { it.pieces.size })
        library.guide("weight-waist", piece)
        for (step in known.page.sections.flatMap { it.blocks }.filterIsInstance<LibraryBlock.Steps>().first().items) stage.onNodeWithText(step).fetchSemanticsNode()
        for (section in known.page.sections) stage.onNodeWithText(section.heading).fetchSemanticsNode()
    }

    @Test
    fun everyGuidesDrawingIsWholeAtTwiceTheSizeInTheDark() {
        for (id in library.guides.keys) {
            library.guide(id, dark = true, fontScale = 2f)
            val drawings = stage.onAllNodes(DRAWING)
            assertEquals(id, library.guides.getValue(id).reading.sections.count { it.figure != null }, drawings.fetchSemanticsNodes().size)
            drawings[0].performScrollTo()
            stage.assertNothingIsCut()
        }
    }

    /** The place of a pause, kept as the app keeps an open card. */
    @Test
    fun aPauseStaysWhenItsCardScrollsAway() {
        library.card()
        stage.onNode(DRAWING).performScrollTo().performClick()
        assertEquals("Paused", stage.state())
        stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(library.health.lines.lastIndex)
        assertTrue(stage.onAllNodes(DRAWING).fetchSemanticsNodes().isEmpty())
        stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(library.health.lines.indexOfFirst { it.content == library.card })
        stage.waitForIdle()
        assertEquals("Paused", stage.state())
    }
}

/** The phone asks for no animations. */
class StillFigureTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>(object : MotionDurationScale { override val scaleFactor = 0f })

    private val library by lazy { Library(stage) }

    @Test fun explanationRestsWithoutStartingALoopUS83AC67() {
        val frames = mutableListOf<Float>()
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                Explanation(100.dp, 2400, .62f, loop = { error("unexpected animation") }) { frames.add(it) }
            }
        }
        stage.onNodeWithTag("explanation").captureToImage()
        stage.mainClock.advanceTimeBy(10_000)
        stage.waitForIdle()
        assertEquals(setOf(.62f), frames.toSet())
    }

    @Test
    fun aDrawingIsItsLastFrameAndNeverMoves() {
        library.guide("weight-waist")
        val drawing = stage.drawing().performScrollTo()
        val still = stage.picture()
        assertFalse("there is nothing to pause", SemanticsActions.OnClick in drawing.fetchSemanticsNode().config)
        assertEquals("Paused" to emptyList<Int>(), stage.state() to stage.marked())
        stage.mainClock.advanceTimeBy(10_000)
        stage.waitForIdle()
        assertEquals(still, stage.picture())
        val step = stage.onAllNodes(hasContentDescription("Step 1, ", substring = true) and hasClickAction())[0]
        step.performClick()
        stage.waitForIdle()
        assertEquals(listOf(0), stage.marked())
        assertNotEquals("a step still shows its own moment", still, stage.picture())
        step.performClick()
        stage.waitForIdle()
        assertEquals(emptyList<Int>() to still, stage.marked() to stage.picture())
    }
}
