package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.ChartData
import com.drstanfield.healthroadmap.health.ChartPoint
import com.drstanfield.healthroadmap.health.ChartView
import com.drstanfield.healthroadmap.health.ChartWindow
import com.drstanfield.healthroadmap.healthconnect.*
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlin.math.ceil
import kotlin.math.roundToLong

private fun LiveMaths.duration(seconds: Double): String {
    val minutes = (seconds / 60).roundToLong()
    val hours = minutes / 60
    val rest = minutes % 60
    return listOfNotNull(
        if (hours > 0) "$hours $hour" else null,
        if (hours == 0L || rest > 0) "$rest $minute" else null,
    ).joinToString(" ")
}

@Composable
private fun LiveTable.nights(rows: List<SleepSession>): List<Night> {
    val zone = ZoneId.systemDefault()
    val today = LocalDate.now(zone)
    val nights = remember(rows, zone, today) { Sleep(this).nights(rows, zone, today) }
    if (nights.isEmpty()) Text(display.words.getValue("empty"))
    return nights
}

@Composable
internal fun SleepContent(table: LiveTable, measure: Measure, rows: List<SleepSession>, open: () -> Unit) {
    val nights = table.nights(rows)
    val latest = nights.lastOrNull() ?: return
    val day = LocalDates.current.day(latest.day.toString())
    val maths = table.display
    val text = maths.words.getValue(latest.total.rule.field) + " " + maths.duration(latest.total.seconds)
    val zone = ZoneId.systemDefault()
    val held = nights.filter { it.total.rule == latest.total.rule }.map {
        LivePoint(it.day.atStartOfDay(zone).toInstant(), it.total.seconds)
    }
    Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).clearAndSetSemantics {
        contentDescription = "${measure.title}, $text, $day"
    }.padding(vertical = 8.dp)) {
        Text(measure.title, style = MaterialTheme.typography.titleMedium)
        Text(text, style = MaterialTheme.typography.titleLarge)
        Quiet(day)
        Trend(maths.trend(held, LocalDate.now(zone), zone).map { it.value }, checkNotNull(colourOf(measure.tint)), Modifier.size(96.dp, 32.dp))
    }
}

@Composable
internal fun SleepPage(table: LiveTable, measure: Measure, rows: List<SleepSession>, view: FitnessView, send: (FitnessEvent) -> Unit) {
    val nights = table.nights(rows)
    if (nights.isEmpty()) return
    val maths = table.display
    val words = maths.words
    val dates = LocalDates.current
    val tint = checkNotNull(colourOf(measure.tint))
    if (view.range == table.rules.hourly) {
        val back = ((view as? FitnessView.Earlier)?.back ?: 0).coerceAtMost(nights.lastIndex)
        val night = nights[nights.lastIndex - back]
        val total = night.total
        Quiet(dates.day(night.day.toString()))
        Row {
            TextButton({ send(FitnessEvent.NightAt(back + 1, nights.lastIndex)) }, Modifier.weight(1f), enabled = back < nights.lastIndex) {
                Text(words.getValue("before"))
            }
            TextButton({ send(FitnessEvent.NightAt(back - 1, nights.lastIndex)) }, Modifier.weight(1f), enabled = back > 0) {
                Text(words.getValue("after"))
            }
        }
        Quiet(words.getValue(total.rule.title))
        Text(maths.duration(total.seconds), style = MaterialTheme.typography.titleLarge)
        Bands(maths, night, tint)
        Breakdown(maths, total)
    } else SleepRange(table, measure, nights, view, send)
}

@Composable
private fun Breakdown(maths: LiveMaths, total: SleepTotal) {
    for ((key, seconds) in total.stages) Text("${maths.words.getValue(key)}  ${maths.duration(seconds)}")
}

@Composable
private fun SleepRange(table: LiveTable, measure: Measure, nights: List<Night>, view: FitnessView, send: (FitnessEvent) -> Unit) {
    val maths = table.display
    val words = maths.words
    val dates = LocalDates.current
    val end = LocalDate.now().plusDays(1)
    val start = end.minus(Period.parse(table.rules.periods.getValue(view.range)))
    val data = remember(nights, start, end) {
        val points = nights.map { ChartPoint(it.day.toEpochDay(), it.total.seconds / 3600, false) }
        val axis = ChartData.LiveAxis(points.first().day, end.toEpochDay() - 1, end.toEpochDay() - start.toEpochDay(), true) {
            LocalDate.ofEpochDay(it).dayOfMonth.toString()
        }
        ChartData(listOf(points), emptyList(), emptyList(), axis)
    }
    val last = nights.last().day
    val back = if (last < start) data.newest - last.toEpochDay() else 0L
    val window = ChartWindow(data, (view as? FitnessView.Viewing)?.chart ?: ChartView(data.newest, back = back.toDouble()))
    val marked = nights.find { it.day.toEpochDay() == window.marked }
    val total = marked?.total ?: Sleep(table).average(nights.filter { window.place(it.day.toEpochDay()) in 0.0..<1.0 })
    val first = LocalDate.ofEpochDay(ceil(window.start - 0.5).toLong())
    Quiet(marked?.let { dates.day(it.day.toString()) }
        ?: dates.day(first.toString()) + " – " + dates.day(first.plusDays(window.length.toLong() - 1).toString()))
    if (total == null) Text(words.getValue("emptyRange").replace("{metric}", measure.title))
    else {
        if (marked == null && total.rule.average == total.rule.title) Quiet(words.getValue("average"))
        val title = if (marked == null) total.rule.average else total.rule.title
        Quiet(words.getValue(title))
        Text(maths.duration(total.seconds), style = MaterialTheme.typography.titleLarge)
    }
    val read = nights[window.reading]
    val said = if (total == null) words.getValue("emptyRange").replace("{metric}", measure.title) else dates.day(read.day.toString()) + ", " + words.getValue(read.total.rule.title) + " " + maths.duration(read.total.seconds)
    val tint = checkNotNull(colourOf(measure.tint))
    BoxWithConstraints {
        val axis = valueAxis(data)
        Chart(window, axis, (constraints.maxWidth - axis.room).coerceAtLeast(1), listOf(tint), tint, measure.title, said) {
            send(FitnessEvent.Move(window, it))
        }
    }
    if (total != null && total.stages.isNotEmpty()) {
        if (marked == null) Quiet(words.getValue("average"))
        Breakdown(maths, total)
    }
}

@Composable
private fun Bands(maths: LiveMaths, night: Night, tint: Color) {
    val start = night.segments.minOf { it.start }
    val end = night.segments.maxOf { it.end }
    val clock = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(LocalConfiguration.current.locales[0])
        .withZone(ZoneId.systemDefault())
    fun time(at: Long) = clock.format(Instant.ofEpochMilli(at))
    if (night.total.stages.isNotEmpty()) Quiet(maths.words.getValue("stages"))
    for (key in night.total.stages.keys + night.segments.map { it.type }) {
        val spans = night.segments.filter { it.type == key }
        val label = maths.words.getValue(key)
        if (key != night.total.rule.title) Quiet(label)
        val times = spans.joinToString(", ") { time(it.start) + " – " + time(it.end) }
        Canvas(Modifier.fillMaxWidth().height(18.dp).semantics { contentDescription = times }) {
            val scale = size.width / (end - start).coerceAtLeast(1).toFloat()
            drawRect(tint.copy(alpha = .1f))
            for (span in spans) drawRect(tint, Offset((span.start - start) * scale, 0f),
                Size(((span.end - span.start) * scale).coerceAtLeast(1f), size.height))
        }
    }
    Quiet(time(start) + " – " + time(end))
}
