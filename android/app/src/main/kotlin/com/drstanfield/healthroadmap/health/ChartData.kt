package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.HistoryMarker
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import java.time.LocalDate

/** Days since 1970. A limit ("<5") is drawn hollow, off the line. */
data class ChartPoint(val day: Long, val value: Double, val limit: Boolean)

/** `lines` is one series, or systolic then diastolic, each oldest first. */
class ChartData(val lines: List<List<ChartPoint>>, val markers: List<HistoryMarker>) {
    private val points = lines.flatten()
    private val markerDays = markers.mapNotNull { epochDay(it.day) }
    val days: LongRange = (points.map { it.day } + markerDays).let { it.min()..it.max() }
    val range: TrendRange = TrendRange.of(points.map { it.value })

    companion object {
        /** Null where there is nothing to draw, or the engine says why not. */
        fun of(history: MetricHistory): ChartData? {
            if (history.unitsNote != null || history.singleReadingLine != null) return null
            val rows = history.rows.filter(history::counts).asReversed()
            val pressure = rows.any { it.systolic != null || it.diastolic != null }
            val lines = if (pressure) {
                listOf(
                    points(rows) { ChartValue(it.systolicValue, it.systolicLimit != null) },
                    points(rows) { ChartValue(it.diastolicValue, it.diastolicLimit != null) },
                )
            } else {
                listOf(points(rows) { ChartValue(it.bound ?: it.number, it.bound != null) })
            }
            return if (lines.all { it.isEmpty() }) null else ChartData(lines, history.markers.orEmpty())
        }

        private class ChartValue(val number: Double?, val limit: Boolean)

        private fun points(rows: List<MetricHistoryRow>, value: (MetricHistoryRow) -> ChartValue) = rows.mapNotNull { row ->
            val read = value(row)
            val day = epochDay(row.day)
            if (day == null || read.number == null) null else ChartPoint(day, read.number, read.limit)
        }
    }
}

fun epochDay(day: String): Long? = runCatching { LocalDate.parse(day).toEpochDay() }.getOrNull()

private val MetricHistoryRow.isActive: Boolean get() = status == "active"

/** False for a row kept as a mistake, and for the latest value when the plan does not use it. */
fun MetricHistory.counts(row: MetricHistoryRow): Boolean = row.isActive && !(row.current && excluded)

val MetricHistory.latest: MetricHistoryRow? get() = rows.find { it.isActive }

val MetricHistoryRow.struck: Boolean get() = !isActive
