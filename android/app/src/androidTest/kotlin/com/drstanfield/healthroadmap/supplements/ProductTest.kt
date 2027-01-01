package com.drstanfield.healthroadmap.supplements

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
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
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.healthOf
import com.drstanfield.healthroadmap.health.tints
import com.drstanfield.healthroadmap.medicines.Medicines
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
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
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
        assertEquals(list.fetchSemanticsNode().positionInRoot.y, stage.onNodeWithTag(line.key).fetchSemanticsNode().positionInRoot.y, 1f)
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
    fun doneSavesTheInlineField() {
        show(taking())
        val list = checkNotNull(runBlocking { store.opened() }.health.screen.myData.supplements.list)
        val row = list.rows.first { it.dose }
        tapTick(row.title)
        val field = hasContentDescription(list.words.whichOne) and hasSetTextAction()
        toList(field)
        stage.onNode(field).performClick()
        stage.onNode(field).performTextReplacement("xyz")
        stage.onNode(field).performImeAction()
        waitUntil("the inline change is saved") { stored.singleOrNull()?.name == "xyz" }
    }
}
