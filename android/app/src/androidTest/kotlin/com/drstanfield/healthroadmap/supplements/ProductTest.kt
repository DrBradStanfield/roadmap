package com.drstanfield.healthroadmap.supplements

import android.view.WindowInsets
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.Density
import com.drstanfield.healthroadmap.bridge.SupplementPoint
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.healthOf
import com.drstanfield.healthroadmap.health.tints
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.Figures
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.HealthList
import com.drstanfield.healthroadmap.ui.LocalFigures
import com.drstanfield.healthroadmap.ui.MedicineControls
import com.drstanfield.healthroadmap.ui.ProductControls
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.SupplementControls
import com.drstanfield.healthroadmap.ui.ValueControls
import com.drstanfield.healthroadmap.values.Values
import java.time.Instant
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Use the engine's answer for the sample without any saved supplements. */
class ProductTest : SupplementPages() {
    private val controls by lazy { Json.decodeFromString<ProductControls>(appText("product-controls.json")) }
    private val visits = mutableListOf<String>()
    private val browser = object : UriHandler {
        override fun openUri(uri: String) { visits.add(uri) }
    }

    private fun answer(market: String?): Health {
        show(taking())
        return runBlocking {
            checkNotNull(EngineClient(StoreStage.engine, "test").screen(files.record.readText(), Instant.now(), market = market).valueOrNull()?.let(::healthOf))
        }
    }

    private fun display(health: Health) {
        val words = held.record.words
        val figures = Figures(words.figureWords, held.record::figure)
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(
                    LocalDensity provides Density(LocalDensity.current.density, 2f),
                    LocalSaveableStateRegistry provides null,
                    LocalUriHandler provides browser,
                    LocalFigures provides figures,
                ) {
                    RoadmapTheme(true) {
                        HealthList(health, tints, ValueControls(Values.Idle(), words) {}, SupplementControls(Supplements.Idle(), words, held.supplements),
                            MedicineControls(Medicines.Idle, words, null), {}, null)
                    }
                }
            }
        }
        stage.waitForIdle()
    }

    private fun at(index: Int) {
        stage.onNodeWithTag(HEALTH_LIST).performScrollToIndex(index)
        stage.waitForIdle()
    }

    private fun click(what: SemanticsMatcher) {
        stage.onNode(what and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        stage.waitForIdle()
    }

    private fun checkSources(inRow: SemanticsMatcher, labels: List<String>) {
        val sources = inRow and hasTestTag("supplement.sources") and hasText(controls.sources) and hasClickAction()
        val buttons = stage.onAllNodes(sources)
        for (i in buttons.fetchSemanticsNodes().indices) buttons[i].performSemanticsAction(SemanticsActions.OnClick)
        stage.waitForIdle()
        labels.forEach { assertTrue(count(inRow and hasText(it)) > 0) }
        stage.assertNothingIsCut()
        for (i in buttons.fetchSemanticsNodes().indices) buttons[i].performSemanticsAction(SemanticsActions.OnClick)
        stage.waitForIdle()
    }

    @Test
    fun everyCardAtDoubleSizeInTheDark() {
        val health = answer("US")
        display(health)
        val links = mutableListOf<String>()
        var products = 0
        health.lines.forEachIndexed { index, line ->
            val item = line.content as? Content.Supplement ?: return@forEachIndexed
            val product = item.row.product ?: return@forEachIndexed
            products++
            at(index)
            val inRow = hasAnyAncestor(hasTestTag(line.key))
            val title = inRow and hasText(item.row.title)
            click(title)
            fun shown(text: String) = assertTrue(count(inRow and hasText(text)) > 0)
            assertEquals(1, count(inRow and hasTestTag("supplement.photo")))
            listOfNotNull(product.headline, product.subline, item.confirm).forEach(::shown)
            (product.lines + product.safety.orEmpty()).forEach(::shown)
            product.points.forEach { shown(it.text) }
            val first = listOfNotNull(product.headline, product.subline)
            val lines = product.lines
            val ordered = first + product.safety.orEmpty() + (if (first.isEmpty()) lines else emptyList()) +
                listOfNotNull(item.confirm) + product.points.map { it.text } + (if (first.isEmpty()) emptyList() else lines) +
                listOfNotNull(product.link?.label)
            val places = ordered.map { stage.onNode(inRow and hasText(it)).fetchSemanticsNode().positionInRoot.y }
            assertEquals(places.sorted(), places)
            product.link?.let {
                click(inRow and hasText(it.label))
                links.add(it.url)
                assertEquals(links, visits)
            }
            if (product.inside.isNotEmpty()) shown(checkNotNull(item.words).inside)
            product.inside.forEach { part ->
                shown(part.title)
                val heading = inRow and hasText(part.title)
                part.card?.let { card ->
                    click(heading)
                    if (card.description.isNotEmpty()) shown(card.description)
                    card.reason?.let(::shown)
                    card.guidelines.orEmpty().forEach(::shown)
                }
                part.note?.let(::shown)
                checkSources(inRow, (part.sources.orEmpty() + part.card?.references.orEmpty()).map { it.label })
                if (part.card != null) click(heading)
            }
            stage.assertNothingIsCut()
            click(title)
            assertEquals(0, count(inRow and hasTestTag("supplement.photo")))
        }
        assertEquals(5, products)
        assertTrue(links.isNotEmpty())
    }

    @Test
    fun closeReturnsTheLongCardToItsTitle() {
        val health = answer("US")
        val index = health.lines.indexOfFirst { (it.content as? Content.Supplement)?.row?.product?.inside.orEmpty().isNotEmpty() }
        val line = health.lines[index]
        val item = line.content as Content.Supplement
        display(health)
        at(index)
        val list = stage.onNodeWithTag(HEALTH_LIST)
        val close = hasContentDescription("${controls.close} ${item.row.title}")
        click(hasText(item.row.title) and hasAnyAncestor(hasTestTag(line.key)))
        stage.onNode(close).assertDoesNotExist()
        val height = list.fetchSemanticsNode().size.height
        list.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, height * 0.8f) }
        stage.waitForIdle()
        click(close)
        stage.onNode(close).assertDoesNotExist()
        stage.onNode(hasTestTag("supplement.photo")).assertDoesNotExist()
        // A card that opens a band has the band's gap of 6 dp above it.
        val gap = with(stage.density) { 6.dp.toPx() }
        val below = stage.onNodeWithTag(line.key).fetchSemanticsNode().positionInRoot.y - list.fetchSemanticsNode().positionInRoot.y
        assertTrue("$below", below in -1f..gap + 1f)
    }

    @Test
    fun theOtherMarketOpensOnlyItsOwnAddress() {
        val health = answer("AU")
        display(health)
        val (index, line) = health.lines.withIndex().single { (it.value.content as? Content.Supplement)?.row?.product != null }
        val row = (line.content as Content.Supplement).row
        at(index)
        val inRow = hasAnyAncestor(hasTestTag(line.key))
        click(inRow and hasText(row.title))
        val link = checkNotNull(row.product?.link)
        click(inRow and hasText(link.label))
        assertEquals(listOf(link.url), visits)
    }

    @Test
    fun aPointExpandsItsOwnSources() {
        val health = answer("US")
        val line = health.lines.first { (it.content as? Content.Supplement)?.row?.product?.inside.orEmpty().any { !it.sources.isNullOrEmpty() } }
        val item = line.content as Content.Supplement
        val product = checkNotNull(item.row.product)
        val part = product.inside.first { !it.sources.isNullOrEmpty() }
        val point = SupplementPoint(checkNotNull(part.note), checkNotNull(part.sources))
        val row = item.row.copy(product = product.copy(points = listOf(point), inside = emptyList()))
        display(Health(health.screen, listOf(line.copy(content = item.copy(row = row)))))
        click(hasText(row.title))
        stage.onNode(hasText(point.text)).assertExists()
        checkSources(hasAnyAncestor(hasTestTag(line.key)), point.sources.map { it.label })
    }

    @Test
    fun noMarketHasNoProductBody() {
        val health = answer(null)
        display(health)
        val rows = health.lines.withIndex().filter { it.value.content is Content.Supplement }
        assertTrue(rows.isNotEmpty())
        for ((index, line) in rows) {
            at(index)
            val title = hasText((line.content as Content.Supplement).row.title) and hasAnyAncestor(hasTestTag(line.key))
            click(title)
            assertEquals(0, count(hasTestTag("supplement.photo")))
            stage.onNode(hasText(checkNotNull(health.screen.myData.supplements.list).words.inside)).assertDoesNotExist()
            click(title)
        }
    }

    @Test
    fun ordinarySourcesAreOpenWithTheCard() {
        val health = answer(null)
        val line = health.lines.first { !(it.content as? Content.Supplement)?.row?.card?.references.isNullOrEmpty() }
        val row = (line.content as Content.Supplement).row
        check(row.product == null)
        display(Health(health.screen, listOf(line)))
        click(hasText(row.title))
        stage.onNode(hasTestTag("supplement.sources")).assertDoesNotExist()
        for (source in checkNotNull(row.card?.references)) assertTrue(count(hasText(source.label)) > 0)
    }

    private fun inlineField(): Content.Supplement {
        show(taking())
        val list = checkNotNull(runBlocking { store.opened() }.health.screen.myData.supplements.list)
        tapTick(list.rows.first { it.dose }.title)
        toList(hasSetTextAction())
        return runBlocking { store.opened() }.health.lines.mapNotNull { it.content as? Content.Supplement }.single { it.taken != null }
    }

    @Test
    fun theDosePageUsesTheSavedName() {
        val item = inlineField()
        stage.onNode(hasSetTextAction()).performClick().performTextReplacement(" xyz ")
        stage.onNode(hasText(checkNotNull(item.day)) and hasClickAction()).performClick()
        waitFor("Dose")
        assertEquals("xyz", sheet.draft.name)
        assertEquals("xyz", stored.single().name)
    }

    @Test
    fun aRefusalKeepsTheInlineDraft() {
        inlineField()
        files.disk.isFull = true
        val field = stage.onNode(hasSetTextAction())
        field.performClick().performTextReplacement("xyz")
        field.performImeAction()
        waitFor(SharedWords.NOT_SAVED)
        tapInDialog("OK")
        stage.onNode(hasSetTextAction() and hasText("xyz")).assertExists()
        files.disk.isFull = false
        field.performClick().performImeAction()
        waitUntil("the retry lands") { stored.singleOrNull()?.name == "xyz" }
    }

    private fun refuseWhile(busy: (Content.Supplement) -> Unit) {
        val item = inlineField()
        val go = CountDownLatch(1)
        files.disk.isFull = true
        files.disk.otherWriter = { go.await() }
        try {
            stage.onNode(hasSetTextAction()).performClick().performTextReplacement("xyz")
            stage.onNode(hasSetTextAction()).performImeAction()
            stage.onNode(hasText("xyz")).assertExists()
            onMain { busy(item) }
        } finally {
            go.countDown()
        }
        waitUntil("the name has its own refusal") { held.supplements.refusal != null }
        waitFor(SharedWords.NOT_SAVED)
    }

    @Test
    fun theRefusalAppearsOverSearch() = refuseWhile {
        held.supplements.search()
        assertTrue(held.supplements.state is Supplements.Open)
    }

    @Test
    fun aTickCannotConsumeTheRefusal() = refuseWhile {
        held.supplements.tap(SupplementChange.Stop(checkNotNull(it.taken).key))
        assertTrue(held.supplements.state is Supplements.Saving)
    }

    @Test
    fun aLowFieldStaysAboveTheKeyboard() {
        inlineField()
        val view = stage.activity.window.decorView
        val field = stage.onNode(hasSetTextAction())
        val target = view.height * 0.8f
        val distance = field.fetchSemanticsNode().boundsInWindow.center.y - target
        stage.onNodeWithTag(HEALTH_LIST).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, distance) }
        stage.waitForIdle()
        val before = field.fetchSemanticsNode().boundsInWindow
        assertTrue(before.center.y > view.height / 2)
        fun keyboardTop() = view.height - view.rootWindowInsets.getInsets(WindowInsets.Type.ime()).bottom
        field.performClick()
        stage.waitUntil(20_000) { view.rootWindowInsets.isVisible(WindowInsets.Type.ime()) && keyboardTop() < before.bottom }
        stage.waitForIdle()
        stage.waitUntil(5_000) {
            val node = field.fetchSemanticsNode()
            node.boundsInWindow.height >= node.size.height - 1 &&
                node.boundsInWindow.bottom <= keyboardTop()
        }
        field.assertIsDisplayed()
    }

    @Test
    fun oneLabelAndOneLine() {
        val words = checkNotNull(inlineField().words)
        val field = stage.onNode(hasSetTextAction() and hasContentDescription(words.whichOne))
        val height = field.fetchSemanticsNode().size.height
        stage.onNode(hasText(words.placeholder)).assertDoesNotExist()
        field.performClick().performTextReplacement("xyz ".repeat(60))
        assertEquals(height, field.fetchSemanticsNode().size.height)
        assertEquals(1, count(hasContentDescription(words.whichOne)))
    }

    @Test
    fun doneSavesTheInlineField() {
        inlineField()
        assertTrue(held.supplements.idle)
        stage.onNode(hasSetTextAction()).performClick().performTextReplacement("xyz")
        assertFalse("an engine change waits for a brand being typed", held.supplements.idle)
        stage.onNode(hasSetTextAction()).performImeAction()
        waitUntil("the inline change is saved") { stored.singleOrNull()?.name == "xyz" }
        waitUntil("the field is at rest") { held.supplements.idle }
    }
}
