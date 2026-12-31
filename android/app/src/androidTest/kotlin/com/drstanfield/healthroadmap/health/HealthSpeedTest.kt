package com.drstanfield.healthroadmap.health

import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.FrameMetrics
import android.view.Window
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.bridge.LibraryFigurePlace
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.bridge.LibraryReadingPiece
import com.drstanfield.healthroadmap.bridge.LibraryReadingSection
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.longer
import com.drstanfield.healthroadmap.engine.shell
import kotlin.time.measureTime
import kotlin.time.measureTimedValue
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** Writes the times to the log under "HealthSpeed". It holds no limit: an emulator is not a phone. */
class HealthSpeedTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    @Test
    fun threeThousandRows() = runBlocking<Unit> {
        val (reader, load) = measureTimedValue { openSample(longer(appText("sample-record.json"))) }
        reader.use {
            val (health, answer) = measureTimedValue { checkNotNull(reader.health()) }
            val first = measureTime { stage.show(HealthState.Shown(health)) }
            log("engine load ${load.inWholeMilliseconds} ms, answer ${answer.inWholeMilliseconds} ms, first draw ${first.inWholeMilliseconds} ms")
            log("My health scroll: ${scroll()}")

            val row = health.screen.myData.vitals.first { it.metric == "weight" }
            val (read, history) = measureTimedValue { checkNotNull(reader.measure(row)) }
            assertEquals(3_003, read.history.rows.size)
            val page = measureTime { stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(read))))) }
            log("history ${history.inWholeMilliseconds} ms, page draw ${page.inWholeMilliseconds} ms")
            log("page scroll: ${scroll()}")
        }
    }

    private fun scroll() = stage.activityRule.scenario.frames(List(8) { "input swipe 500 1900 500 500 200" })
}

/** On its own: Compose's test rule holds back the drawing a chart does while it moves. */
class ChartSpeedTest {
    @get:Rule
    val stage = ActivityScenarioRule(MainActivity::class.java)

    @Test
    fun threeThousandValues() = runBlocking<Unit> {
        openSample(longer(appText("sample-record.json"))).use { reader ->
            val health = checkNotNull(reader.health())
            val row = health.screen.myData.vitals.first { it.metric == "weight" }
            stage.scenario.draw(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(checkNotNull(reader.measure(row)))))))
            instrumentation.waitForIdleSync()
            log("chart moved: ${stage.scenario.frames(List(8) { "input swipe 300 1000 900 1000 200" })}")
            log("chart held: ${stage.scenario.frames(listOf("input motionevent DOWN 300 1000", "sleep 1") + List(60) { "input motionevent MOVE ${300 + it * 10} 1000" } + "input motionevent UP 900 1000")}")
        }
    }
}

/** Every drawing while it plays, and while its page moves under a finger. */
class FigureSpeedTest {
    @get:Rule
    val stage = ActivityScenarioRule(MainActivity::class.java)

    @Test
    fun everyDrawing() = runBlocking<Unit> {
        openSample().use { sample ->
            val health = checkNotNull(sample.health())
            val page = checkNotNull(sample.guide(LibraryLink(id = "weight-waist", title = "")))
            for (key in listOf(null) + LibraryFigureKey.KNOWN) {
                val section = LibraryReadingSection(key?.value ?: "No drawing", List(12) { LibraryReadingPiece.Paragraph("Words under the drawing, to scroll past.") }, key, LibraryFigurePlace.LEADS)
                val read = GuideRead(page.page, LibraryReading(listOf(section)), key?.let { mapOf(it to checkNotNull(sample.figure(it))) }.orEmpty())
                stage.scenario.draw(HealthState.Shown(health, listOf(Page.Guide(LibraryLink(id = "${key?.value}", title = ""), read = Load.Shown(read)))))
                instrumentation.waitForIdleSync()
                log("${key?.value} plays: ${stage.scenario.frames(listOf("sleep 4"))}")
                log("${key?.value} scrolls: ${stage.scenario.frames(List(3) { listOf("input swipe 500 1500 500 1200 200", "input swipe 500 1200 500 1500 200") }.flatten())}")
            }
        }
    }
}

/** Each frame whole, and this app's own share of it: what the phone's main thread did. The rest is the emulator's software GPU. */
private fun ActivityScenario<MainActivity>.frames(steps: List<String>): String {
    val whole = mutableListOf<Long>()
    val ours = mutableListOf<Long>()
    val parts = listOf(FrameMetrics.INPUT_HANDLING_DURATION, FrameMetrics.ANIMATION_DURATION, FrameMetrics.LAYOUT_MEASURE_DURATION, FrameMetrics.DRAW_DURATION)
    val heard = Window.OnFrameMetricsAvailableListener { _, metrics, _ ->
        val frame = FrameMetrics(metrics)
        whole += frame.getMetric(FrameMetrics.TOTAL_DURATION)
        ours += parts.sumOf(frame::getMetric)
    }
    onActivity { it.window.addOnFrameMetricsAvailableListener(heard, Handler(Looper.getMainLooper())) }
    steps.forEach(::shell)
    onActivity { it.window.removeOnFrameMetricsAvailableListener(heard) }
    return "${whole.size} frames, whole ${whole.inWords()}, ours ${ours.inWords()}"
}

private fun List<Long>.inWords(): String = if (isEmpty()) "none" else sorted().let { all -> listOf(all[size / 2], all[size * 95 / 100], all.last()).joinToString(" / ") { "%.1f".format(it / 1e6) } + " ms (median, 95th, worst)" }

private fun log(words: String) = Log.i("HealthSpeed", words)
