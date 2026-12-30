package com.drstanfield.healthroadmap.health

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme

internal typealias Stage = AndroidComposeTestRule<ActivityScenarioRule<MainActivity>, MainActivity>

internal suspend fun openSample(record: String = appText("sample-record.json")) = RecordReader.open(instrumentation.targetContext.assets, record)

internal val tints get() = RowTints.read(appText("shared-constants.json"))

/** The app's screens over a state the test chooses, in the app's own window. */
internal fun Stage.show(state: HealthState, dark: Boolean = false, fontScale: Float = 1f) {
    var shown by mutableStateOf(state)
    activityRule.scenario.onActivity { activity ->
        activity.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                RoadmapTheme(dark) { RoadmapApp(shown, tints, { shown = shown.on(HealthEvent.Opened(it)) }) { shown = shown.on(HealthEvent.Back) } }
            }
        }
    }
    waitForIdle()
}

/** Every text a list shows from its first row to its last, in order. `look` sees each screenful. */
internal fun Stage.scrollThrough(list: String, rows: Int, look: () -> Unit = {}): List<String> {
    val seen = mutableListOf<String>()
    for (row in 0 until rows) {
        onNodeWithTag(list).performScrollToIndex(row)
        waitForIdle()
        look()
        val now = onNodeWithTag(list, useUnmergedTree = true).fetchSemanticsNode().texts()
        val overlap = (minOf(seen.size, now.size) downTo 0).first { seen.takeLast(it) == now.take(it) }
        seen += now.drop(overlap)
    }
    return seen
}

private fun SemanticsNode.texts(): List<String> =
    config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + children.sortedBy { it.boundsInRoot.top }.flatMap { it.texts() }
