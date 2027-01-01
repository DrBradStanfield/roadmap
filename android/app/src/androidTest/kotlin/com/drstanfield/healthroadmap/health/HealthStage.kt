package com.drstanfield.healthroadmap.health

import android.content.Intent
import android.os.Bundle
import android.os.Parcel
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.afterDraw
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.ui.EraseControls
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import com.drstanfield.healthroadmap.ui.MedicineControls
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.ScreeningControls
import com.drstanfield.healthroadmap.ui.SupplementControls
import com.drstanfield.healthroadmap.ui.ValueControls
import com.drstanfield.healthroadmap.values.Values
import java.time.Instant
import org.junit.Assert.assertTrue

internal typealias Stage = AndroidComposeTestRule<ActivityScenarioRule<MainActivity>, MainActivity>

internal suspend fun openSample(record: String = appText("sample-record.json")) = Sample(EngineHost.open(instrumentation.targetContext.assets), record)

/** The packed engine with one of its doors answering as `change`, a JavaScript function of the answer, makes it. */
internal suspend fun openChanged(door: String, change: String, record: String = appText("sample-record.json")) =
    Sample(EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + ";(()=>{const real=HealthEngine.$door;HealthEngine.$door=(...a)=>{const sent=real(...a),o=JSON.parse(sent.value);return {...sent,value:JSON.stringify(($change)(o)??o)}}})();", EnginePorts()), record)

/** A record and an engine of the test's own. Ask for `health` first. */
internal class Sample(host: EngineHost, private val text: String) : AutoCloseable by host {
    private val engine = EngineClient(host, "test")
    private lateinit var reader: RecordReader

    suspend fun health(): Health? = engine.screen(text, Instant.now()).valueOrNull()?.let(::healthOf)?.also { reader = RecordReader(engine, OpenRecord(text, it, emptyMap())) }

    suspend fun measure(row: MyDataRow): MeasureRead? = reader.measure(row)
    suspend fun guide(link: LibraryLink): GuideRead? = reader.guide(link)
    suspend fun figure(key: LibraryFigureKey): Figure? = reader.figure(key)
}

/** The app itself, launched over the made-up record. */
internal val sampleIntent get() = Intent(instrumentation.targetContext, MainActivity::class.java).putExtra(MainActivity.SAMPLE, true)

internal fun activityOf(rule: ActivityScenarioRule<MainActivity>): MainActivity {
    lateinit var found: MainActivity
    rule.scenario.onActivity { found = it }
    return found
}

internal val tints get() = RowTints.read(appText("shared-constants.json"))

/** The app's screens over a state the test chooses, in the app's own window. Answers the state as it is after any taps. */
internal fun Stage.show(state: HealthState, dark: Boolean = false, fontScale: Float = 1f, figure: suspend (LibraryFigureKey) -> Figure? = { null }): () -> HealthState = activityRule.scenario.draw(state, dark, fontScale, figure).also { waitForIdle() }

internal fun ActivityScenario<MainActivity>.draw(state: HealthState, dark: Boolean = false, fontScale: Float = 1f, figure: suspend (LibraryFigureKey) -> Figure? = { null }, store: RecordStore? = null): () -> HealthState {
    val values = ValueControls(Values.Idle(), QuestionWords.read(appText("shared-constants.json"))) {}
    var shown by mutableStateOf(state)
    onActivity { activity ->
        activity.setContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
                RoadmapTheme(dark) { RoadmapApp(shown, tints, values, EraseControls(Erase.Idle, values.words) {}, ScreeningControls(Screenings.Idle(), values.words) {}, SupplementControls(Supplements.Idle(), values.words, null), MedicineControls(Medicines.Idle, values.words, null), figure, { shown = shown.on(HealthEvent.Opened(it)) }, drawn = store?.afterDraw(activity.window.decorView) ?: { _ -> }) { shown = shown.on(HealthEvent.Back) } }
            }
        }
    }
    return { shown }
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

/** Every text of My health, one row of the list at a time. */
internal fun Stage.textOf(health: Health): List<String> = health.lines.flatMapIndexed { index, line ->
    onNodeWithTag(HEALTH_LIST).performScrollToIndex(index)
    waitForIdle()
    onNodeWithTag(line.key, useUnmergedTree = true).fetchSemanticsNode().texts()
}

private fun SemanticsNode.texts(): List<String> =
    config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + children.sortedBy { it.boundsInRoot.top }.flatMap { it.texts() }

internal fun Stage.swipeUp(list: String) {
    onNodeWithTag(list).performTouchInput { swipeUp(startY = height * 0.8f, endY = height * 0.4f) }
    waitForIdle()
}

/** Every text on screen is whole: inside the screen, not shortened, and broken only between words. */
internal fun Stage.assertNothingIsCut() {
    val screen = activity.resources.displayMetrics.widthPixels
    for (node in onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()) {
        val laid = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(laid)
        val words = node.config.getOrNull(SemanticsProperties.Text)
        val right = node.positionInRoot.x + node.size.width
        assertTrue("$words runs off the side", node.positionInRoot.x >= 0 && right <= screen)
        for (text in laid) {
            val widest = (0 until text.lineCount).maxOf { text.getLineRight(it) - text.getLineLeft(it) }
            assertTrue("$words is wider than its place", widest <= node.size.width + 1)
            assertTrue("$words is taller than its place", text.multiParagraph.height <= node.size.height + 1)
            assertTrue("$words is shortened", (0 until text.lineCount).none { text.isLineEllipsized(it) })
            for (line in 0 until text.lineCount - 1) {
                val end = text.getLineEnd(line)
                val inside = text.layoutInput.text.text
                assertTrue("$words breaks inside a word", end >= inside.length || !inside[end - 1].isLetter() || !inside[end].isLetter())
            }
        }
    }
}

/** What Android would keep of a screen, as text to search. */
internal fun bytesOf(bundle: Bundle): String {
    val parcel = Parcel.obtain()
    try {
        bundle.writeToParcel(parcel, 0)
        // Two-byte text can start on either byte.
        return parcel.marshall().run { decodeToString() + String(this, Charsets.UTF_16LE) + String(drop(1).toByteArray(), Charsets.UTF_16LE) }
    } finally {
        parcel.recycle()
    }
}

/** What Compose hands Android to keep, for every window, but for the random key a launcher (share sheet, permission) finds its answer by. */
@Suppress("DEPRECATION")
fun composeKeeps(bundle: Bundle): List<String> = bundle.keySet().flatMap { key ->
    val inside = bundle.get(key) as? Bundle ?: return@flatMap emptyList()
    if (key.startsWith("SaveableStateRegistry")) inside.keySet().filterNot { launcherKey.matches("${inside.get(it)}") }.map { "$key $it ${inside.get(it)}" } else composeKeeps(inside)
}

private val launcherKey = Regex("\\[[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}]")
