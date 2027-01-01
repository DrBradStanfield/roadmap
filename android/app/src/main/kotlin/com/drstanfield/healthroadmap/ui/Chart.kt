package com.drstanfield.healthroadmap.ui

import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.drop
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.health.ChartData
import com.drstanfield.healthroadmap.health.ChartEvent
import com.drstanfield.healthroadmap.health.ChartPoint
import com.drstanfield.healthroadmap.health.ChartRange
import com.drstanfield.healthroadmap.health.ChartWindow
import com.drstanfield.healthroadmap.health.TrendRange
import com.drstanfield.healthroadmap.health.chartLabels
import java.text.NumberFormat
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.roundToInt

/**
 * The part of a chart in view. A swipe moves it, and a finger that rests on it holds the nearest day. Systolic is solid and diastolic dashed.
 * TalkBack reads it one value at a time, as its own control: a swipe up or down goes to the next.
 */
@Composable
fun Chart(shown: ChartWindow, axis: ValueAxis, width: Int, tints: List<Color>, marker: Color, history: MetricHistory, send: (ChartEvent) -> Unit) {
    val row = shown.read.second
    val said = "${LocalDates.current.day(row.day)}, ${row.value} ${row.unit ?: history.unit}".trim()
    Chart(shown, axis, width, tints, marker, history.label, said, send)
}

@Composable
internal fun Chart(shown: ChartWindow, axis: ValueAxis, width: Int, tints: List<Color>, marker: Color, label: String, said: String, send: (ChartEvent) -> Unit) {
    val now by rememberUpdatedState(shown)
    val tell by rememberUpdatedState(send)
    val large = largeText()
    val measurer = rememberTextMeasurer(cacheSize = 32)
    val ink = axisInk()
    val grid = MaterialTheme.colorScheme.outlineVariant
    val ground = MaterialTheme.colorScheme.surface
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val dates = LocalDates.current
    val touch = LocalHapticFeedback.current
    LaunchedEffect(touch) {
        snapshotFlow { now.held }.drop(1).collect { if (it != null) touch.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    }
    val moving = rememberScrollableState { drag ->
        val before = now
        val day = width / before.length.toFloat()
        val back = (before.view.back + drag / day).coerceIn(0.0, before.furthest)
        tell(ChartEvent.Moved(back - before.view.back))
        ((back - before.view.back) * day).toFloat()
    }
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(if (large) 440.dp else 220.dp)
            .clearAndSetSemantics {
                contentDescription = label
                stateDescription = said
                val last = shown.chart.places.lastIndex
                progressBarRangeInfo = ProgressBarRangeInfo(shown.reading.toFloat(), 0f..last.toFloat(), (last - 1).coerceAtLeast(0))
                setProgress { to -> tell(ChartEvent.Read(stepped(now.reading, to))); true }
            }
            .scrollable(moving, Orientation.Horizontal)
            .pointerInput(width) {
                fun held(at: Offset) = tell(ChartEvent.Held(now.start + at.x / width * now.length))
                detectDragGesturesAfterLongPress(::held, { tell(ChartEvent.Released) }, { tell(ChartEvent.Released) }) { change, _ -> held(change.position) }
            },
    ) {
        val right = width.toFloat()
        val foot = size.height - axis.line - 6.dp.toPx()
        val x = { day: Long -> (shown.place(day) * right).toFloat() }
        val y = { value: Double -> (foot - (value - axis.low) / (axis.high - axis.low) * (foot - axis.line / 2)).toFloat() }
        axis.values.forEach { (value, words) ->
            drawLine(grid, Offset(0f, y(value)), Offset(right, y(value)), 1.dp.toPx())
            drawText(words, topLeft = Offset(size.width - words.size.width, y(value) - words.size.height / 2f))
        }
        val end = shown.start + shown.length
        val live = shown.chart.live
        val ticks = if (live == null) shown.range.ticks(shown.start, end, sparse = large) else {
            val step = ceil(shown.length / (if (large) 2 else 4)).toLong()
            (ceil(shown.start).toLong()..floor(end).toLong()).filter { it.mod(step) == 0L }
        }
        for (day in ticks) {
            val at = ((day - shown.start) / shown.length * right).toFloat()
            drawLine(grid, Offset(at, axis.line / 2f), Offset(at, foot), 1.dp.toPx(), pathEffect = dashes(3.dp.toPx(), 3.dp.toPx()))
            if (!chartLabels(day.toDouble(), shown.start, shown.length)) continue
            val words = measurer.measure(live?.tick?.invoke(day) ?: if (shown.range <= ChartRange.MONTH) dates.dayAndMonth(day) else dates.monthOnly(day), ink)
            drawText(words, topLeft = Offset((at - words.size.width / 2f).coerceIn(0f, (right - words.size.width).coerceAtLeast(0f)), size.height - words.size.height))
        }
        clipRect(0f, 0f, right, size.height) {
            for ((day, _) in shown.chart.markers) {
                if (day + 1 > shown.start && day < end) drawLine(marker, Offset(x(day), 0f), Offset(x(day), foot), 1.dp.toPx(), pathEffect = dashes(4.dp.toPx(), 4.dp.toPx()))
            }
            shown.held?.let { drawLine(quiet.copy(alpha = 0.5f), Offset(x(it), 0f), Offset(x(it), foot), 1.dp.toPx()) }
            shown.chart.lines.forEachIndexed { index, points ->
                if (live == null) joined(shown.chart.joined[index].around(shown.start, end), x, y, tints[index], dashed = index > 0)
                points.around(shown.start, end).forEach { point ->
                    val radius = if (point.day == shown.marked) 5.4.dp.toPx() else 3.1.dp.toPx()
                    val spot = Offset(x(point.day), y(point.value))
                    if (live?.bars == true) {
                        val bar = (right * 0.7 / shown.length).toFloat()
                        drawLine(tints[index], spot, Offset(spot.x, foot), bar)
                    }
                    if (live?.bars != true || point.day == shown.marked || point.value == 0.0) drawCircle(tints[index], radius, spot)
                    if (point.limit) drawCircle(ground, radius - 2.dp.toPx(), Offset(x(point.day), y(point.value)))
                }
            }
        }
    }
}

/** TalkBack asks for a place a step away, or for less than one when there are few. */
internal fun stepped(from: Int, to: Float): Int = when {
    to > from -> maxOf(from + 1, to.roundToInt())
    to < from -> minOf(from - 1, to.roundToInt())
    else -> from
}

/** Those in view and the next on either side, where a line leaves it. Oldest first. */
internal fun List<ChartPoint>.around(start: Double, end: Double): List<ChartPoint> {
    fun firstAfter(place: Double) = binarySearch { if (it.day + 0.5 < place) -1 else 1 }.let { -it - 1 }
    return subList((firstAfter(start) - 1).coerceAtLeast(0), (firstAfter(end) + 1).coerceAtMost(size))
}

internal fun dashes(on: Float, off: Float) = PathEffect.dashPathEffect(floatArrayOf(on, off))

private fun DrawScope.joined(points: List<ChartPoint>, x: (Long) -> Float, y: (Double) -> Float, tint: Color, dashed: Boolean) {
    val path = Path()
    points.forEachIndexed { index, point -> if (index == 0) path.moveTo(x(point.day), y(point.value)) else path.lineTo(x(point.day), y(point.value)) }
    drawPath(path, tint, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = if (dashed) dashes(6.dp.toPx(), 4.dp.toPx()) else null))
}

/** Where Swift Charts puts its lines: every second day, each Sunday, every second month and every third. Half as many when `sparse`. */
internal fun ChartRange.ticks(start: Double, end: Double, sparse: Boolean): List<Long> {
    val days = ceil(start).toLong()..floor(end).toLong()
    val times = if (sparse) 2 else 1
    fun months(every: Int, from: Int) = generateSequence(LocalDate.ofEpochDay(days.first).withDayOfMonth(1)) { it.plusMonths(1) }
        .takeWhile { it.toEpochDay() <= days.last }.filter { (it.monthValue - from).mod(every * times) == 0 }.map { it.toEpochDay() }.filter { it in days }.toList()
    return when (this) {
        ChartRange.WEEK -> days.filter { it.mod(2 * times) == 0 }
        ChartRange.MONTH -> days.filter { (it - SUNDAY).mod(7 * times) == 0 }
        ChartRange.HALF_YEAR -> months(2, from = 3)
        ChartRange.YEAR -> months(3, from = 2)
    }
}

/** The first Sunday since 1970. */
private const val SUNDAY = 3

/** The numbers on the right, the lowest first. `room` is their width, and `line` their height. */
class ValueAxis(val values: List<Pair<Double, TextLayoutResult>>, gap: Float) {
    val room: Int = ceil(values.maxOf { it.second.size.width } + gap).toInt()
    val line: Int = values.maxOf { it.second.size.height }
    val low: Double = values.first().first
    val high: Double = values.last().first
}

@Composable
private fun axisInk() = MaterialTheme.typography.labelSmall.copy(color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun valueAxis(chart: ChartData): ValueAxis {
    val measurer = rememberTextMeasurer()
    val ink = axisInk()
    val locale = LocalConfiguration.current.locales[0]
    val gap = scaled(6)
    val density = LocalDensity.current
    return remember(chart, ink, locale, density) {
        val (places, values) = marks(chart.range)
        val numbers = NumberFormat.getInstance(locale).apply { minimumFractionDigits = places; maximumFractionDigits = places }
        ValueAxis(values.map { it to measurer.measure(numbers.format(it), ink) }, with(density) { gap.toPx() })
    }
}

/** The finest round step that takes three gaps or fewer, as Swift Charts draws it, and how many decimals it needs. */
internal fun marks(range: TrendRange): Pair<Int, List<Double>> {
    val power = 10.0.pow(floor(log10((range.high - range.low) / 3)))
    fun gaps(step: Double) = floor(range.low / step + 1e-9).toLong()..ceil(range.high / step - 1e-9).toLong()
    val step = listOf(1.0, 2.0, 2.5, 5.0, 10.0, 20.0).map { it * power }.first { step -> gaps(step).let { it.last - it.first } <= 3 }
    val places = generateSequence(0) { it + 1 }.first { (step * 10.0.pow(it)).let { whole -> abs(whole - round(whole)) < 1e-6 } }
    return places to gaps(step).map { it * step }
}
