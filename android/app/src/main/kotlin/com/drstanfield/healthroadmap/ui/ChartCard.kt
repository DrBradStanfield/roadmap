package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.HistoryMarker
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.health.ChartEvent
import com.drstanfield.healthroadmap.health.ChartRange
import com.drstanfield.healthroadmap.health.ChartView
import com.drstanfield.healthroadmap.health.ChartWindow
import com.drstanfield.healthroadmap.health.MeasureRead
import com.drstanfield.healthroadmap.engine.ResolvedWords
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.counts
import com.drstanfield.healthroadmap.health.latest
import com.drstanfield.healthroadmap.values.isPressure
import kotlin.math.roundToInt

/** A value's headline and chart. With one day there is no trend, and the engine says so. */
@Composable
fun ChartCard(read: MeasureRead, view: ChartView, tints: RowTints, words: QuestionWords, send: (ChartEvent) -> Unit) {
    val history = read.history
    val w = phoneWords()
    val marker = tints.markerTint.colour() ?: MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
        val one = history.singleReadingLine.takeIf { read.chart != null }
        if (read.chart == null || one != null) {
            Headline(history, w)
            Quiet(one ?: history.unitsNote ?: w.phoneWord("history.empty"))
        } else {
            val shown = remember(read.chart, view) { ChartWindow(read.chart, view) }
            Ranges(shown.range, words.chartWords) { send(ChartEvent.Picked(it)) }
            Ranged(shown, read, tints, marker, w, send)
            if (read.row.isPressure) Legend(listOf(words.entryWords.systolic, words.entryWords.diastolic).zip(linesOf(tints, read)))
        }
        read.chart?.let { Changes(it.markers.map { (_, change) -> change }, marker, w) }
    }
}

@Composable
private fun linesOf(tints: RowTints, read: MeasureRead): List<Color> {
    val dark = LocalDark.current
    return listOf(tints.line(read.row, dark), tints.diastolic(dark)).map { colourOf(it) ?: MaterialTheme.colorScheme.primary }
}

@Composable
internal fun <T> rangePick(current: T, pick: (T) -> Unit): (T) -> Unit {
    val touch = LocalHapticFeedback.current
    return { next ->
        if (current != next) touch.performHapticFeedback(HapticFeedbackType.SegmentTick)
        pick(next)
    }
}

@Composable
private fun Ranges(shown: ChartRange, words: QuestionWords.Chart, pick: (ChartRange) -> Unit) = SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
    val select = rangePick(shown, pick)
    ChartRange.entries.forEachIndexed { index, range ->
        SegmentedButton(range == shown, { select(range) }, SegmentedButtonDefaults.itemShape(index, ChartRange.entries.size), Modifier.heightIn(min = 48.dp), icon = {}) {
            Text(range.letters, Modifier.semantics { contentDescription = words.ranges.getValue(range.letters) }, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** What a finger holds stands over its day, in the headline's place. */
@Composable
private fun Ranged(shown: ChartWindow, read: MeasureRead, tints: RowTints, marker: Color, words: ResolvedWords, send: (ChartEvent) -> Unit) = BoxWithConstraints {
    val axis = valueAxis(shown.chart)
    val width = constraints.maxWidth - axis.room
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.fillMaxWidth()) {
            Headline(read.history, words, Modifier.alpha(if (shown.held == null) 1f else 0f))
            shown.held?.let { day ->
                val at = (shown.place(day) * width).roundToInt()
                shown.chart.row(day)?.let { Callout(it, read.history, Modifier.align(Alignment.BottomStart).over(at)) }
            }
        }
        Chart(shown, axis, width, linesOf(tints, read), marker, read.history, send)
    }
}

/** Centred on `at`, and never past either side. */
private fun Modifier.over(at: Int) = layout { measurable, room ->
    val words = measurable.measure(room.copy(minWidth = 0))
    layout(room.maxWidth, words.height) { words.place((at - words.width / 2).coerceIn(0, room.maxWidth - words.width), 0) }
}

/** The latest value. One the plan does not use is quiet. */
@Composable
private fun Headline(history: MetricHistory, words: ResolvedWords, modifier: Modifier = Modifier) {
    val latest = history.latest
    val counts = latest != null && history.counts(latest)
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Column(modifier.semantics(mergeDescendants = true) {}) {
        Text(words.phoneWord("history.latest"), style = MaterialTheme.typography.titleSmall, color = quiet)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                latest?.value ?: words.phoneWord("history.none"),
                Modifier.alignByBaseline(),
                style = MaterialTheme.typography.headlineLarge.copy(fontWeight = if (counts) FontWeight.SemiBold else FontWeight.Normal),
                color = if (counts) MaterialTheme.colorScheme.onSurface else quiet,
            )
            latest?.let { Text(it.unit ?: history.unit, Modifier.alignByBaseline(), style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Normal), color = quiet) }
        }
        latest?.let { Quiet(LocalDates.current.day(it.day)) }
    }
}

@Composable
private fun Callout(row: MetricHistoryRow, history: MetricHistory, modifier: Modifier) {
    Column(modifier.background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(10.dp)).padding(10.dp, 6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(row.value, Modifier.alignByBaseline(), style = MaterialTheme.typography.titleLarge)
            Quiet(row.unit ?: history.unit, Modifier.alignByBaseline())
        }
        Quiet(LocalDates.current.day(row.day))
    }
}

@Composable
private fun Legend(lines: List<Pair<String, Color>>) = FlowRow(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(16.dp)) {
    lines.forEachIndexed { index, (name, tint) ->
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Canvas(Modifier.size(16.dp, 2.dp)) { drawLine(tint, Offset(0f, center.y), Offset(size.width, center.y), size.height, pathEffect = if (index > 0) dashes(4.dp.toPx(), 2.dp.toPx()) else null) }
            Text(name, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun Changes(changes: List<HistoryMarker>, tint: Color, words: ResolvedWords) {
    if (changes.isEmpty()) return
    val dates = LocalDates.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(words.phoneWord("history.changes"), style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = MaterialTheme.colorScheme.onSurfaceVariant)
        for (change in changes) {
            Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                Box(Modifier.size(2.dp, 12.dp).background(tint))
                Text("${dates.day(change.day)}: ${change.label}", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
