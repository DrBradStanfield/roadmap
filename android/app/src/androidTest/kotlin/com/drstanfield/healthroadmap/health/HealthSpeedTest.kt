package com.drstanfield.healthroadmap.health

import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.FrameMetrics
import android.view.Window
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.engine.appText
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
            val (read, history) = measureTimedValue { checkNotNull(reader.measure(row, health.screen)) }
            assertEquals(3_003, read.history.rows.size)
            val page = measureTime { stage.show(HealthState.Shown(health, listOf(Page.Measure(row, Load.Shown(read))))) }
            log("history ${history.inWholeMilliseconds} ms, page draw ${page.inWholeMilliseconds} ms, scroll: ${scroll()}")
        }
    }

    private fun scroll(): String {
        val frames = mutableListOf<Long>()
        val heard = Window.OnFrameMetricsAvailableListener { _, metrics, _ -> frames += FrameMetrics(metrics).getMetric(FrameMetrics.TOTAL_DURATION) / 1_000_000 }
        stage.activityRule.scenario.onActivity { it.window.addOnFrameMetricsAvailableListener(heard, Handler(Looper.getMainLooper())) }
        repeat(8) { shell("input swipe 500 1900 500 500 200") }
        stage.activityRule.scenario.onActivity { it.window.removeOnFrameMetricsAvailableListener(heard) }
        val sorted = frames.sorted()
        return "${sorted.size} frames, median ${sorted[sorted.size / 2]} ms, 95th ${sorted[sorted.size * 95 / 100]} ms, worst ${sorted.last()} ms"
    }

    private fun log(words: String) = Log.i("HealthSpeed", words)
}
