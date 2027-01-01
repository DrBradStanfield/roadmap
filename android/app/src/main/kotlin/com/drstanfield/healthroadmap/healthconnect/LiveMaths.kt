package com.drstanfield.healthroadmap.healthconnect

import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import kotlinx.serialization.Serializable

// Replay health-core's table locally. Readings must never cross the engine bridge.
@Serializable
internal class LiveMaths(
    val measures: List<Measure>, val words: Map<String, String>,
    val ranges: List<Span>,
    val stages: Map<String, String>, val hour: String, val minute: String,
    val summaries: Map<String, SummaryRule>,
    private val nightHour: Int,
    private val trendDays: Long,
    private val trendMinimum: Int,
    private val trendFallback: Int,
) {
    fun nightDay(start: ZonedDateTime): LocalDate =
        if (start.hour < nightHour) start.toLocalDate() else start.toLocalDate().plusDays(1)

    fun trend(held: List<LivePoint>, today: LocalDate, zone: ZoneId): List<LivePoint> {
        val first = today.minusDays(trendDays - 1)
        val past = held.filter { it.at.atZone(zone).toLocalDate() <= today }
        val recent = past.filter { it.at.atZone(zone).toLocalDate() >= first }
        return if (recent.size >= trendMinimum) recent else past.takeLast(trendFallback)
    }

    fun covered(intervals: List<Pair<Double, Double>>): Double {
        var through = Double.NEGATIVE_INFINITY
        var seconds = 0.0
        for ((start, end) in intervals.sortedBy { it.first }) {
            if (end <= start) continue
            seconds += (end - maxOf(start, through)).coerceAtLeast(0.0)
            through = maxOf(through, end)
        }
        return seconds
    }
}

@Serializable
internal class SummaryRule(private val operation: Operation, private val include: Include) {
    enum class Operation { sum, mean }
    enum class Include { present, positive }

    fun apply(points: List<Double?>): Double? {
        val held = points.filterNotNull().filter { include == Include.present || it > 0 }
        if (held.isEmpty()) return null
        return when (operation) {
            Operation.sum -> held.sum()
            Operation.mean -> held.average()
        }
    }
}
