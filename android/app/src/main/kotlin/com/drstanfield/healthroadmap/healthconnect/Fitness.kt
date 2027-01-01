package com.drstanfield.healthroadmap.healthconnect

import com.drstanfield.healthroadmap.health.ChartData
import com.drstanfield.healthroadmap.health.ChartEvent
import com.drstanfield.healthroadmap.health.ChartPoint
import com.drstanfield.healthroadmap.health.ChartView
import com.drstanfield.healthroadmap.health.ChartWindow
import java.math.RoundingMode
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private class Table(val liveDisplay: LiveMaths)

@Serializable
internal class FitnessRules(
    val sleep: SleepRules, val fitness: Map<String, FitnessRule>, val periods: Map<String, String>,
    val hourly: String, val dailySummary: String,
)

internal class LiveTable(source: String, rules: String) {
    val display = Json { ignoreUnknownKeys = true }.decodeFromString<Table>(source).liveDisplay
    val rules = Json.decodeFromString<FitnessRules>(rules)
}

@Serializable
internal class Measure(
    val key: String, val title: String, val tint: String, val unit: String, val spokenUnit: String,
    val decimals: Int, val grouped: Boolean,
) {
    val metric get() = Metric.valueOf(key)
}

@Serializable
internal class FitnessRule(val opening: String, val bucket: String, val rounding: String)

@Serializable
internal class Span(val range: String, val spoken: String)

internal class Fitness(val table: LiveTable, val measure: Measure, val locale: Locale, val zone: ZoneId) {
    val rule = table.rules.fitness.getValue(measure.key)
    private val numbers = NumberFormat.getNumberInstance(locale).apply {
        isGroupingUsed = measure.grouped
        minimumFractionDigits = measure.decimals
        maximumFractionDigits = measure.decimals
        roundingMode = RoundingMode.valueOf(rule.rounding)
    }

    fun number(value: Double): String = numbers.format(value.toBigDecimal())

    fun buckets(rows: List<LivePoint>, hourly: Boolean): List<LivePoint> {
        val summary = table.display.summaries.getValue(rule.bucket)
        return rows.groupBy {
            val local = it.at.atZone(zone)
            if (hourly) local.withMinute(0).withSecond(0).withNano(0).toInstant()
            else local.toLocalDate().atStartOfDay(zone).toInstant()
        }.toSortedMap().mapNotNull { (at, points) ->
            summary.apply(points.map { it.value })?.let { LivePoint(at, it) }
        }
    }

    fun summary(range: String) = if (range == table.rules.hourly) rule.bucket else table.rules.dailySummary
}

internal sealed interface FitnessView {
    val range: String
    data class Opening(override val range: String) : FitnessView
    data class Earlier(override val range: String, val back: Int) : FitnessView
    data class Viewing(override val range: String, val chart: ChartView) : FitnessView
}

internal sealed interface FitnessEvent {
    data object ClearSelection : FitnessEvent
    class Pick(val range: String) : FitnessEvent
    class NightAt(val back: Int, val last: Int) : FitnessEvent
    class Move(val window: ChartWindow, val event: ChartEvent) : FitnessEvent
}

internal fun transition(view: FitnessView, event: FitnessEvent): FitnessView = when (event) {
    FitnessEvent.ClearSelection -> when (view) {
        is FitnessView.Earlier, is FitnessView.Opening -> view
        is FitnessView.Viewing -> view.copy(chart = view.chart.copy(marked = null))
    }
    is FitnessEvent.NightAt -> when {
        event.back !in 0..event.last -> view
        event.back == 0 -> FitnessView.Opening(view.range)
        else -> FitnessView.Earlier(view.range, event.back)
    }
    is FitnessEvent.Pick -> if (event.range == view.range) view else FitnessView.Opening(event.range)
    is FitnessEvent.Move -> {
        val next = event.window.on(event.event)
        FitnessView.Viewing(view.range, if (event.event is ChartEvent.Moved) next.copy(marked = null) else next)
    }
}

internal class FitnessChart(val metric: Fitness, rows: List<LivePoint>, range: String, today: LocalDate) {
    private val hourly = range == metric.table.rules.hourly
    private val zone = metric.zone
    private val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(metric.locale)
    private val end = today.plusDays(1)
    private val start = end.minus(Period.parse(metric.table.rules.periods.getValue(range)))
    private fun index(day: LocalDate) = if (hourly) day.atStartOfDay(zone).toEpochSecond() / 3600 else day.toEpochDay()
    private fun hour(index: Long) = Instant.ofEpochSecond(index * 3600 + offset).atZone(zone)
    private val offset = end.atStartOfDay(zone).toEpochSecond().mod(3600L)
    private val points = metric.buckets(rows, hourly).map {
        ChartPoint(if (hourly) it.at.epochSecond / 3600 else it.at.atZone(zone).toLocalDate().toEpochDay(), it.value, false)
    }
    private val first = if (hourly) index(hour(points.first().day).toLocalDate()) else points.first().day
    private val axis = ChartData.LiveAxis(first, index(end) - 1, index(end) - index(start), metric.rule.bucket == "total") {
        if (hourly) time.format(hour(it)) else LocalDate.ofEpochDay(it).dayOfMonth.toString()
    }
    val data = ChartData(listOf(points), emptyList(), emptyList(), axis)

    fun label(place: Long, date: (String) -> String): String = if (hourly) {
        val at = hour(place)
        "${date(at.toLocalDate().toString())} ${time.format(at)}"
    } else date(LocalDate.ofEpochDay(place).toString())

    fun window(view: FitnessView): ChartWindow {
        val last = points.last().day
        val back = when {
            last >= index(start) -> 0L
            hourly -> index(start) - index(hour(last).toLocalDate())
            else -> axis.end - last
        }
        val kept = (view as? FitnessView.Viewing)?.chart ?: ChartView(axis.end, back = back.toDouble())
        if (!hourly) return ChartWindow(data, kept)
        return ChartWindow(data, kept) {
            val day = hour(it).toLocalDate()
            index(day.plusDays(1)) - index(day)
        }
    }

    fun headline(window: ChartWindow, kind: String): Double? {
        val visible = points.filter { window.place(it.day) in 0.0..<1.0 }
        return metric.table.display.summaries.getValue(kind).apply(visible.map { it.value })
    }
}
