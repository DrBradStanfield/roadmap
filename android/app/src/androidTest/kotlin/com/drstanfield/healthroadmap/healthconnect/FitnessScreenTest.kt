package com.drstanfield.healthroadmap.healthconnect

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.Density
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.testText
import com.drstanfield.healthroadmap.health.*
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.ui.*
import com.drstanfield.healthroadmap.values.Values
import java.io.File
import java.security.MessageDigest
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class FitnessScreenTest {
    @get:Rule val stage = createAndroidComposeRule<MainActivity>(object : MotionDurationScale { override val scaleFactor = 0f })
    private val shared = appText("shared-constants.json")
    private val table = LiveTable(shared, testText("fitness-rules.json"))
    private val words = QuestionWords.read(shared)
    private val settings = words.reminderWords.openSettings
    private val measures = table.display.measures.filter { it.key in table.rules.fitness }
    private val grants = measures.map { it.metric }.toSet()
    private val now = Instant.now().minusSeconds(1)
    private val points = listOf(LivePoint(now, Math.PI), LivePoint(now.minusSeconds(172800), Math.E))
    private val reader = FakeLiveReader(Readings(grants.associateWith { points }), grants)
    private val mark = File(instrumentation.targetContext.cacheDir, java.util.UUID.randomUUID().toString())
    private val model = LiveModel(LiveAccess(mark, reader), emptyFlow(), { 0L }, { true }, Dispatchers.Unconfined, Dispatchers.Unconfined)
    private val chart = SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)
    private val list get() = stage.onNodeWithTag(HEALTH_LIST)

    @After fun close() {
        model.leave()
        mark.delete()
    }

    @Test fun settingsAccessUS83AC62() {
        var opened = 0
        val controls = LiveControls(table, model, settings, {}, { opened++ })
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent { RoadmapTheme { controls.Settings() } }
        }
        stage.runOnIdle { model.resume() }
        word("connect").assertExists()
        word("disclosure").assertExists()
        stage.onNodeWithText(settings).performClick()
        stage.runOnIdle {
            assertEquals(1, opened)
            mark.createNewFile()
            reader.allowed = grants
            model.refresh()
        }
        stage.onNodeWithText("Connected to Health Connect").assertExists()
        stage.runOnIdle {
            reader.beforeRead = { error("failed") }
            model.refresh()
        }
        word("failure").assertExists()
        reader.beforeRead = {}
        word("failure").performClick()
        stage.onNodeWithText("Connected to Health Connect").assertExists()
        for (reason in listOf(Availability.Missing.Install, Availability.Missing.Update)) {
            stage.runOnIdle {
                reader.status = reason
                model.refresh()
            }
            word(reason.name.lowercase()).performClick()
            word("unavailable").assertDoesNotExist()
            stage.onNodeWithText(settings).assertDoesNotExist()
        }
        stage.runOnIdle {
            assertEquals(3, opened)
            reader.status = Availability.Missing.Unsupported
            model.refresh()
        }
        word("unavailable").assertExists()
        stage.onNodeWithText(settings).assertDoesNotExist()
    }

    private fun show(dark: Boolean) {
        val screen = runBlocking { openSample().use { checkNotNull(it.health()).screen } }
        val lines = checkNotNull(healthOf(screen, true)).lines
        val ordinary = checkNotNull(healthOf(screen)).lines
        assertEquals(ordinary.map { it.key }, lines.filter { line -> ordinary.any { it.key == line.key } }.map { it.key })
        assertTrue(ordinary.filter { it.content is Content.Card } == lines.filter { it.content is Content.Card })
        assertEquals("fitness.liveMetrics", lines.single { it.content == Content.Fitness }.key)
        var state by mutableStateOf<HealthState>(HealthState.Shown(Health(screen, lines)))
        val controls = LiveControls(table, model, settings, { wanted -> model.connect(wanted) {} }, {})
        val values = ValueControls(Values.Idle(), words) {}
        val colours = tints
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f), LocalLive provides controls) {
                    RoadmapTheme(dark) {
                        RoadmapApp(state, colours, values, EraseControls(Erase.Idle, words) {},
                            ScreeningControls(Screenings.Idle(), words) {}, SupplementControls(Supplements.Idle(), words, null),
                            MedicineControls(Medicines.Idle, words, null), { null }, { state = state.on(HealthEvent.Opened(it)) }) {
                            state = state.on(HealthEvent.Back)
                        }
                    }
                }
            }
        }
        list.performScrollToIndex(lines.indexOfFirst { it.content == Content.Fitness })
    }

    private fun word(key: String) = stage.onNodeWithText(table.display.words.getValue(key))
    private fun row(key: String) = hasContentDescription(measures.first { it.key == key }.title + ",", substring = true) and hasClickAction()

    @Test fun noSleepInvitationWithoutHealthConnectUS83AC22() = with(stage) {
        show(false)
        runOnIdle { model.resume() }
        list.performScrollToNode(hasTestTag("sleep.liveMetrics"))
        val invitation = hasText(table.display.words.getValue("sleep")) and hasAnyAncestor(hasTestTag("sleep.liveMetrics"))
        onNode(invitation).assertExists()
        for (reason in Availability.Missing.entries) {
            reader.status = reason
            runOnIdle { model.resume() }
            onNode(invitation).assertDoesNotExist()
        }
        Unit
    }

    @Test fun sleepCanAskAloneAndKeepFitnessUS83AC27() = with(stage) {
        show(false)
        runOnIdle { model.resume() }
        val slot = hasTestTag("sleep.liveMetrics")
        list.performScrollToNode(slot)
        val connect = hasText(table.display.words.getValue("connect")) and hasAnyAncestor(slot)
        onNode(connect).performScrollTo().performClick()
        runOnIdle {
            val ticket = (model.state.value as LiveState.Requesting).ticket
            assertEquals(setOf(Metric.sleep), ticket.wanted)
            model.answer(ticket, setOf(Metric.sleep))
            reader.allowed = setOf(Metric.sleep)
            model.resume()
        }
        onNode(connect).assertDoesNotExist()
        reader.allowed = grants
        runOnIdle { model.refresh() }
        list.performScrollToNode(slot)
        onNode(connect).performScrollTo().performClick()
        runOnIdle {
            model.answer((model.state.value as LiveState.Requesting).ticket, emptySet())
            model.resume()
            assertEquals(grants, (model.state.value as LiveState.Showing).grants)
        }
        list.performScrollToNode(slot)
        onNode(connect).assertExists()
        Unit
    }

    @Test fun accessStatesUS83AC22() = with(stage) {
        show(false)
        word("connect").assertDoesNotExist()
        for ((reason, key) in listOf(Availability.Missing.Install to "install", Availability.Missing.Update to "update",
            Availability.Missing.Unsupported to "unavailable")) {
            reader.status = reason
            runOnIdle { model.refresh() }
            word(key).assertExists()
        }
        reader.status = Availability.Available
        val checking = CompletableDeferred<Unit>()
        reader.beforeStatus = { checking.await() }
        runOnIdle { model.refresh() }
        word("reading").assertExists()
        runOnIdle { checking.complete(Unit) }
        word("permission").assertExists()
        word("connect").performClick()
        word("reading").assertExists()
        runOnIdle { model.answer((model.state.value as LiveState.Requesting).ticket, emptySet()) }
        word("reading").assertExists()
        runOnIdle { model.resume() }
        word("denied").assertExists()
        onNodeWithText(settings).assertExists()
        reader.allowed = setOf(Metric.sleep)
        runOnIdle { model.refresh() }
        onNodeWithText(settings).assertExists()
        word("connect").assertDoesNotExist()
        reader.allowed = setOf(Metric.steps)
        reader.rows = Readings(emptyMap())
        runOnIdle { model.refresh() }
        word("empty").assertExists()
        reader.rows = Readings(mapOf(Metric.steps to points))
        val reading = CompletableDeferred<Unit>()
        reader.beforeRead = { reading.await(); error("failed") }
        runOnIdle { model.refresh() }
        word("reading").assertExists()
        runOnIdle { reading.complete(Unit) }
        reader.beforeRead = {}
        word("failure").performClick()
        onNode(row("steps")).assertExists()
        onNode(row("vo2Max")).assertDoesNotExist()
        assertNothingIsCut()
        Unit
    }

    private fun files() = instrumentation.targetContext.noBackupFilesDir.walkTopDown().filter { it.isFile }.associate {
        it.path to MessageDigest.getInstance("SHA-256").digest(it.readBytes()).toList()
    }

    /** Saving by hand leaves the activity stopped, and Compose draws nothing until it resumes. */
    private fun save(into: Bundle) {
        stage.activityRule.scenario.onActivity { instrumentation.callActivityOnSaveInstanceState(it, into) }
        stage.activityRule.scenario.moveToState(Lifecycle.State.CREATED).moveToState(Lifecycle.State.RESUMED)
    }

    private fun checkSleepLayout() {
        try {
            stage.assertNothingIsCut()
        } catch (_: AssertionError) {
            fail("Sleep layout clipped")
        }
    }

    private val sleep = table.display.measures.single { it.metric == Metric.sleep }

    private fun night(daysAgo: Long): SleepSession {
        val start = LocalDate.now().minusDays(daysAgo).atStartOfDay(ZoneId.systemDefault()).toInstant()
        return SleepSession(start, start.plusSeconds(12345), null, emptyList())
    }

    @Test fun emptySleepWeekSpeaksTheVisibleMessageUS83AC22() = with(stage) {
        val week = table.display.ranges[1].range
        val view = FitnessView.Viewing(week, ChartView(LocalDate.now().toEpochDay(), back = 9.0))
        val rows = listOf(night(21), night(1))
        activityRule.scenario.onActivity { activity ->
            activity.setContent { RoadmapTheme { Column { SleepPage(table, sleep, rows, view) {} } } }
        }
        val empty = table.display.words.getValue("emptyRange").replace("{metric}", sleep.title)
        onNodeWithText(empty).assertExists()
        assertTrue(onNode(chart).fetchSemanticsNode().config[SemanticsProperties.StateDescription] == empty)
    }

    @Test fun turningThePhoneKeepsTheEarlierNightUS83AC22() = with(stage) {
        mark.createNewFile()
        reader.allowed = setOf(Metric.sleep)
        reader.rows = Readings(emptyMap(), listOf(night(3), night(1)))
        val factory = viewModelFactory {
            initializer { LiveModel(LiveAccess(mark, reader), emptyFlow(), { 0L }, { true }, Dispatchers.Unconfined, Dispatchers.Unconfined) }
        }
        fun openSleep() {
            activityRule.scenario.onActivity { activity ->
                val held = ViewModelProvider(activity, factory)["sleep", LiveModel::class.java]
                held.resume()
                val controls = LiveControls(table, held, settings, {}, {})
                activity.setContent { RoadmapTheme { controls.PageFor(sleep.key) {} } }
            }
        }
        openSleep()
        word("after").assertIsNotEnabled()
        word("before").performScrollTo().performClick()
        word("before").assertIsNotEnabled()
        activityRule.scenario.recreate()
        openSleep()
        word("before").assertIsNotEnabled()
        word("after").assertIsEnabled().performScrollTo().performClick()
        word("after").assertIsNotEnabled()
        Unit
    }

    @Test fun sleepAndWithdrawalLeaveStorageAloneUS83AC22() = with(stage) {
        mark.createNewFile()
        val start = now.minusSeconds(172800)
        val end = start.plusSeconds(12345)
        val detail = SleepStage(start, end, SleepSessionRecord.STAGE_TYPE_LIGHT)
        val staged = SleepSession(start, end, null, listOf(detail))
        val plain = SleepSession(start.minusSeconds(86400), end.minusSeconds(86400), null, emptyList())
        reader.allowed = grants + Metric.sleep
        reader.rows = Readings(mapOf(Metric.steps to points), listOf(staged, plain))
        show(true)
        val before = files()
        runOnIdle { model.resume() }
        val title = sleep.title
        val target = hasContentDescription("$title,", substring = true) and hasClickAction()
        list.performScrollToNode(hasTestTag("sleep.liveMetrics"))
        onNode(target).performClick()
        word("timeAsleep").assertExists()
        word("stages").assertExists()
        checkSleepLayout()
        word("before").performScrollTo().performClick()
        word("session").assertExists()
        word("stages").assertDoesNotExist()
        word("after").performScrollTo().performClick()
        for (span in table.display.ranges.drop(1)) {
            onNodeWithText(span.range).performScrollTo().performClick().assertIsSelected()
            word("averageAsleep").assertExists()
            word("average").assertExists()
            onNode(chart).assertExists()
            checkSleepLayout()
        }
        val saved = Bundle()
        save(saved)
        val bytes = bytesOf(saved)
        assertTrue(listOf(start, end).none { it.toString() in bytes || it.toEpochMilli().toString() in bytes })
        runOnIdle { model.leave() }
        word("averageAsleep").assertDoesNotExist()
        runOnIdle { model.resume() }
        onNodeWithText(table.display.ranges.last().range).assertIsSelected()
        reader.allowed = grants
        runOnIdle { model.refresh() }
        word("averageAsleep").assertDoesNotExist()
        onNode(chart).assertDoesNotExist()
        word("denied").assertExists()
        assertTrue((model.state.value as LiveState.Showing).readings.sleep.isEmpty())
        assertTrue(before == files())
        assertTrue(mark.length() == 0L)
    }

    @Test fun pagesAndWithdrawalLeaveStorageAloneUS83AC22() = with(stage) {
        mark.createNewFile()
        reader.allowed = grants
        show(true)
        val before = files()
        runOnIdle { model.resume() }
        for (measure in measures) {
            val target = row(measure.key)
            list.performScrollToNode(target)
            onNode(target).performClick()
            waitForIdle()
            onNodeWithText(table.rules.fitness.getValue(measure.key).opening).assertIsSelected()
            for (span in table.display.ranges) {
                onNodeWithText(span.range).performClick().assertIsSelected()
                word("history").assertExists()
                word("disclosure").assertExists()
                val said = onNode(chart).fetchSemanticsNode().config[SemanticsProperties.StateDescription]
                assertTrue(measure.spokenUnit in said)
            }
            onNode(chart).performSemanticsAction(SemanticsActions.SetProgress) { it(0f) }
            assertNothingIsCut()
            val saved = Bundle()
            save(saved)
            val bytes = bytesOf(saved)
            assertTrue(points.none { it.value.toString() in bytes || it.at.toString() in bytes })
            runOnIdle { model.leave() }
            onNode(chart).assertDoesNotExist()
            runOnIdle { model.resume() }
            onNodeWithText(table.display.ranges.last().range).assertIsSelected()
            reader.allowed = grants - measure.metric
            runOnIdle { model.resume() }
            onNode(chart).assertDoesNotExist()
            word("denied").assertExists()
            onNodeWithText(settings).assertExists()
            onNodeWithContentDescription(SharedWords.BACK).performClick()
            waitForIdle()
            list.performScrollToNode(row(measures.first { it != measure }.key))
            onNode(target).assertDoesNotExist()
            reader.allowed = grants
            runOnIdle { model.refresh() }
        }
        assertTrue(before == files())
        assertEquals(0L, mark.length())
    }
}
