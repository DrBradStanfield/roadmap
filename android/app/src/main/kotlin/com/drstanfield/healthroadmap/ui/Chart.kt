package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.ChartData
import com.drstanfield.healthroadmap.health.ChartPoint
import com.drstanfield.healthroadmap.health.epochDay
import java.text.NumberFormat
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.pow

/** Every value on its day. Systolic is solid and diastolic dashed. TalkBack reads the list below instead. */
@Composable
fun Chart(chart: ChartData, tints: List<Color>) {
    val measurer = rememberTextMeasurer()
    val ink = MaterialTheme.typography.labelSmall.copy(color = MaterialTheme.colorScheme.onSurfaceVariant)
    val grid = MaterialTheme.colorScheme.outlineVariant
    val ground = MaterialTheme.colorScheme.surface
    val marker = MaterialTheme.colorScheme.onSurfaceVariant
    val dates = LocalDates.current
    val locale = LocalConfiguration.current.locales[0]
    val axis = remember(chart, ink, locale) { Axis.of(chart, measurer, ink, dates, NumberFormat.getInstance(locale)) }
    Canvas(Modifier.fillMaxWidth().height(scaled(170) + 60.dp).clearAndSetSemantics {}) {
        val plot = Plot(chart, axis, size.width, size.height, edge = 6.dp.toPx(), gap = 6.dp.toPx())
        axis.values.forEach { (value, words) ->
            val y = plot.y(value)
            drawLine(grid, Offset(0f, y), Offset(plot.right, y), 1f)
            drawText(words, topLeft = Offset(size.width - words.size.width, y - words.size.height / 2f))
        }
        axis.days.forEach { (day, words) ->
            val x = (plot.x(day) - words.size.width / 2f).coerceIn(0f, (plot.right - words.size.width).coerceAtLeast(0f))
            drawText(words, topLeft = Offset(x, size.height - words.size.height))
        }
        chart.markers.mapNotNull { epochDay(it.day) }.forEach { day ->
            drawLine(marker, Offset(plot.x(day), 0f), Offset(plot.x(day), plot.foot), 1.dp.toPx(), pathEffect = dashes(4.dp.toPx()))
        }
        chart.lines.forEachIndexed { index, points -> series(points, plot, tints[index % tints.size], ground, dashed = index > 0) }
    }
}

private fun dashes(length: Float) = PathEffect.dashPathEffect(floatArrayOf(length, length))

private fun DrawScope.series(points: List<ChartPoint>, plot: Plot, tint: Color, ground: Color, dashed: Boolean) {
    val path = Path()
    points.filterNot { it.limit }.forEachIndexed { index, point ->
        if (index == 0) path.moveTo(plot.x(point.day), plot.y(point.value)) else path.lineTo(plot.x(point.day), plot.y(point.value))
    }
    drawPath(path, tint, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = if (dashed) dashes(5.dp.toPx()) else null))
    val radius = if (points.size > CROWDED) 1.dp.toPx() else 3.5.dp.toPx()
    points.forEach {
        val at = Offset(plot.x(it.day), plot.y(it.value))
        drawCircle(tint, radius, at)
        if (it.limit) drawCircle(ground, radius - 1.5.dp.toPx(), at)
    }
}

private const val CROWDED = 120

/** Where a day and a value fall on the canvas. */
private class Plot(chart: ChartData, axis: Axis, width: Float, height: Float, private val edge: Float, gap: Float) {
    val right = width - axis.values.maxOf { it.second.size.width } - gap
    val foot = height - axis.days.maxOf { it.second.size.height } - gap
    private val head = axis.values.maxOf { it.second.size.height } / 2f
    private val first = chart.days.first
    private val span = (chart.days.last - first).coerceAtLeast(1)
    private val single = chart.days.last == first
    private val low = axis.values.first().first
    private val high = axis.values.last().first

    fun x(day: Long) = if (single) right / 2 else edge + (day - first).toFloat() / span * (right - 2 * edge)
    fun y(value: Double) = (foot - (value - low) / (high - low) * (foot - head)).toFloat()
}

private class Axis(val values: List<Pair<Double, TextLayoutResult>>, val days: List<Pair<Long, TextLayoutResult>>) {
    companion object {
        fun of(chart: ChartData, measurer: TextMeasurer, style: TextStyle, dates: Dates, numbers: NumberFormat): Axis {
            val step = roundStep((chart.range.high - chart.range.low) / 3)
            val places = maxOf(0, -floor(log10(step)).toInt())
            numbers.minimumFractionDigits = places
            numbers.maximumFractionDigits = places
            val values = (floor(chart.range.low / step).toLong()..ceil(chart.range.high / step).toLong()).map { it * step }
            val span = chart.days.last - chart.days.first
            val days = listOf(0L, span / 2, span).map { chart.days.first + it }.distinctBy(dates::month)
            return Axis(values.map { it to measurer.measure(numbers.format(it), style) }, days.map { it to measurer.measure(dates.month(it), style) })
        }

        /** 1, 2 or 5 times a power of ten, at least as big as `rough`. */
        private fun roundStep(rough: Double): Double {
            val power = 10.0.pow(floor(log10(rough)))
            return listOf(1.0, 2.0, 5.0, 10.0).first { it * power >= rough * 0.999 } * power
        }
    }
}
