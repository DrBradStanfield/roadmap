package com.drstanfield.healthroadmap.health

import android.content.Intent
import android.content.IntentFilter
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryPage
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.calendarChanges
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.ResolvedWords
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.MEASURE_LIST
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC13 to AC15 */
class RecordPagesScreenTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    private fun find(text: String) {
        stage.onNodeWithTag(MEASURE_LIST).performScrollToNode(hasText(text))
        stage.onNodeWithText(text).assertIsDisplayed()
    }

    @Test
    fun readingAgainKeepsTheControlsAndHoldsCorrections() = runBlocking {
        openSample().use { sample ->
            val health = checkNotNull(sample.health())
            val row = health.screen.myData.vitals.first { it.metric == "weight" }
            val read = checkNotNull(sample.measure(row))
            val reading = Load.Reading(read, MeasureDetails(read.seen, read.due, read.tiles, read.guides))
            val page = Page.Measure(row, reading)
            stage.show(HealthState.Shown(health, listOf(page)))
            stage.onNodeWithContentDescription(ValueWords.ADD_DATA).assertIsEnabled()
            find(ResolvedWords(appText("phone-words.json")).phoneWord("entry.unit"))
            find("Show All Data")
            stage.onNodeWithText("Show All Data").performClick()
            val value = read.history.rows.first()
            val line = stage.onAllNodesWithText("${value.value} ${value.unit ?: read.history.unit}".trim())[0]
            val actions = line.assertIsDisplayed().fetchSemanticsNode().config
            assertTrue(SemanticsActions.OnClick !in actions && SemanticsActions.CustomActions !in actions)
            Unit
        }
    }

    @Test
    fun theModelKeepsHistoryWhenTheSecondReadFailsAndRetries() = runBlocking {
        val files = StoreStage("failed-history")
        files.record.writeText(StoreStage.sample)
        val failOnce = """
            ;(() => {
              const history = HealthEngine.historyJson;
              let reads = 0;
              HealthEngine.historyJson = (...args) => ++reads === 2 ? {value: '{}'} : history(...args);
            })();
        """.trimIndent()
        EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + failOnce, EnginePorts()).use { engine ->
            val store = RecordStore(RecordFile(files.folder)) { engine }
            val row = store.opened().health.screen.myData.vitals.first { it.metric == "weight" }
            val app = stage.activity.application
            val model = stage.runOnIdle { RecordModel(app, store) }
            fun page() = model.state.value.pages.singleOrNull() as? Page.Measure
            stage.waitUntil(15000) { model.state.value is HealthState.Shown }
            stage.runOnIdle { model.open(Page.Measure(row)) }
            stage.waitUntil(15000) { page()?.read is Load.Shown }
            val first = checkNotNull(page()?.read?.retained)
            store.resume()
            stage.waitUntil(15000) { page()?.read is Load.Unread }
            assertTrue(page()?.read?.retained === first)
            stage.runOnIdle { model.open(checkNotNull(page())) }
            stage.waitUntil(15000) { page()?.read is Load.Shown }
            assertTrue(page()?.read?.retained !== first)
        }
        files.clear()
        Unit
    }

    @Test
    fun aFailedRefreshKeepsTheChartAndRetryAsksAgain() = runBlocking {
        openSample().use { sample ->
            val health = checkNotNull(sample.health())
            val row = health.screen.myData.vitals.first { it.metric == "weight" }
            val read = checkNotNull(sample.measure(row))
            val page = Page.Measure(row, Load.Unread(read, MeasureDetails(read.seen, null, emptyList(), read.guides)))
            val shown = stage.show(HealthState.Shown(health, listOf(page)))
            stage.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).assertExists()
            find("Your ${row.label} values could not be read. They are still in your record.")
            stage.onNodeWithText(ValueWords.ADD_FIRST).assertDoesNotExist()
            find("Try again")
            stage.onNodeWithText("Try again").performClick()
            stage.runOnIdle { assertTrue((shown().pages.single() as Page.Measure).read is Load.Reading) }
        }
    }

    @Test
    fun guidesAreIndependentOfHistoryAndTheLabLinkOpensItsOwnSeries() = runBlocking {
        openSample().use { sample ->
            val health = checkNotNull(sample.health())
            val row = health.screen.myData.bloodTests.first { it.metric == "creatinine" }
            val read = checkNotNull(sample.measure(row))
            val link = LibraryLink("guide", "Read more")
            val page = Page.Measure(row, Load.Reading(null, MeasureDetails(read.seen, null, emptyList(), listOf(link))))
            val shown = stage.show(HealthState.Shown(health, listOf(page)))
            find(link.title)
            stage.onNodeWithText(ValueWords.ADD_FIRST).assertDoesNotExist()
            find("Lab eGFR results")
            stage.onNodeWithText("Lab eGFR results").performClick()
            stage.runOnIdle { assertTrue((shown().pages.last() as Page.Measure).row.id == "lab:egfr") }
        }
    }

    @Test
    fun theCalculatedReadingIsOnThePageNamedByTheEngine() = runBlocking {
        val record = appText("sample-record.json").replace("metricName\":\"egfr", "metricName\":\"other")
        openSample(record).use { sample ->
            val health = checkNotNull(sample.health())
            val data = health.screen.myData
            val row = data.bloodTests.single { it.id == data.planRows?.egfrOnPage }
            val read = checkNotNull(sample.measure(row))
            stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(read)))))
            find("eGFR")
            stage.onNodeWithText("Calculated", substring = true).assertIsDisplayed()
            stage.onNodeWithText("Lab eGFR results").assertDoesNotExist()
            Unit
        }
    }

    @Test
    fun aFailedReadWithNoCurrentValueStillOffersTheFirstEntry() {
        val health = runBlocking { openSample().use { checkNotNull(it.health()) } }
        val row = health.screen.myData.rows.first().copy(metric = "not-recorded", series = null, latest = null)
        val seen = com.drstanfield.healthroadmap.record.OpenRecord("{}", health, emptyMap()).seen
        val page = Page.Measure(row, Load.Unread(null, MeasureDetails(seen, null, emptyList(), emptyList())))
        stage.show(HealthState.Shown(health, listOf(page)))
        find(ValueWords.ADD_FIRST)
        find("Try again")
    }

    @Test
    fun theTitleIsTheArticlesAndAFailedGuideSaysSo() {
        val health = runBlocking { openSample().use { checkNotNull(it.health()) } }
        val link = LibraryLink("guide", "Short")
        val page = LibraryPage(link.id, "Full article title", "Summary", "Group", emptyList(), emptyList())
        val read = GuideRead(page, LibraryReading(emptyList()), emptyMap())
        stage.show(HealthState.Shown(health, listOf(Page.Guide(link, read = Load.Shown(read)))), fontScale = 2f)
        stage.onNodeWithText("GROUP").assertIsDisplayed()
        stage.onNodeWithText(page.title).assertIsDisplayed()
        stage.show(HealthState.Shown(health, listOf(Page.Guide(link, read = Load.Failed))))
        stage.onNodeWithText("The library could not be opened").assertIsDisplayed()
    }

    @Test
    fun returningAndTheDayBroadcastEachRedrawMyHealth() {
        val activity = stage.activity
        fun drawn() = (activity.model.state.value as? HealthState.Shown)?.health
        stage.waitUntil(15000) { drawn() != null }
        val before = drawn()
        stage.activityRule.scenario.moveToState(Lifecycle.State.STARTED).moveToState(Lifecycle.State.RESUMED)
        stage.waitUntil(15000) { drawn() != null && drawn() !== before }
        val resumed = drawn()
        stage.runOnIdle {
            // Only the system can send ACTION_DATE_CHANGED. Unregistering proves this instance was registered.
            activity.unregisterReceiver(activity.dayChanged)
            val filter = IntentFilter().apply { calendarChanges.forEach { addAction(it) } }
            ContextCompat.registerReceiver(activity, activity.dayChanged, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }
        stage.runOnIdle { activity.dayChanged.onReceive(activity, Intent(Intent.ACTION_DATE_CHANGED)) }
        stage.waitUntil(15000) { drawn() != null && drawn() !== resumed }
        stage.onNodeWithTag(com.drstanfield.healthroadmap.ui.HEALTH_LIST).assertIsDisplayed()
    }
}
