package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.HistoryMarker
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.values.BLOOD_PRESSURE
import java.time.LocalDate

/** Days since 1970. A limit ("<5") is drawn hollow, off the line. */
data class ChartPoint(val day: Long, val value: Double, val limit: Boolean) : com.drstanfield.healthroadmap.entry.Unprinted()

/** Built once for each history, never while a finger moves. `lines` is one series, or systolic then diastolic, each oldest first. `rows` are those drawn, newest first. */
class ChartData(val lines: List<List<ChartPoint>>, val rows: List<Pair<Long, MetricHistoryRow>>, val markers: List<Pair<Long, HistoryMarker>>, val live: LiveAxis? = null) {
    class LiveAxis(val first: Long, val end: Long, val length: Long, val bars: Boolean, val tick: (Long) -> String)
    /** The points a line joins. */
    val joined: List<List<ChartPoint>> = lines.map { line -> line.filterNot { it.limit } }
    val days: List<Long> = if (live == null) rows.map { it.first }.distinct() else lines.single().asReversed().map { it.day }
    private val spanned = days + markers.map { it.first }
    val first: Long = live?.first ?: spanned.min()
    val newest: Long = live?.end ?: spanned.max()
    val places = if (live == null) rows.map { it.first } else days
    val opening: ChartRange = ChartRange.opening(spanned)
    val range: TrendRange = lines.flatten().map { it.value }.let { values ->
        if (live?.bars == true) TrendRange(0.0, maxOf(1.0, values.max()))
        else chartRoom(values) ?: if (values.min() < values.max()) TrendRange(values.min(), values.max()) else TrendRange.of(values)
    }
    private val byDay = rows.reversed().toMap()

    /** The first of a day's rows. */
    fun row(day: Long): MetricHistoryRow? = byDay[day]

    companion object {
        /** Every row that is not a mistake, one the plan does not use too. Null where there is nothing to draw, or the units vary. */
        fun of(history: MetricHistory): ChartData? {
            if (history.unitsNote != null) return null
            val rows = history.rows.filter { !it.struck }.mapNotNull { row -> epochDay(row.day)?.let { it to row } }
            val lines = if (history.metric == BLOOD_PRESSURE) {
                listOf(points(rows, { it.systolicValue }) { it.systolicLimit != null }, points(rows, { it.diastolicValue }) { it.diastolicLimit != null })
            } else {
                listOf(points(rows, { it.bound ?: it.number }) { it.bound != null })
            }
            val drawn = lines.flatten().map { it.day }.toSet()
            return if (drawn.isEmpty()) null else ChartData(lines, rows.filter { it.first in drawn }, history.markers.orEmpty().mapNotNull { marker -> epochDay(marker.day)?.let { it to marker } })
        }

        private fun points(rows: List<Pair<Long, MetricHistoryRow>>, value: (MetricHistoryRow) -> Double?, limit: (MetricHistoryRow) -> Boolean) =
            rows.asReversed().mapNotNull { (day, row) -> value(row)?.let { ChartPoint(day, it, limit(row)) } }
    }
}

fun epochDay(day: String): Long? = runCatching { LocalDate.parse(day).toEpochDay() }.getOrNull()

/** False for a row kept as a mistake, and for the latest value when the plan does not use it. */
fun MetricHistory.counts(row: MetricHistoryRow): Boolean = !row.struck && !(row.current && excluded)

val MetricHistory.latest: MetricHistoryRow? get() = rows.find { !it.struck }

val MetricHistoryRow.struck: Boolean get() = status != "active"
