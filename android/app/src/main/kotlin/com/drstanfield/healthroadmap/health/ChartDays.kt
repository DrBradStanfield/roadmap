package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.engine.ResolvedWords
import java.time.LocalDate
import kotlin.math.abs
import kotlin.math.max

/** health-core's `CHART_RANGES`, held to `chart-days-cases.json`. */
enum class ChartRange(val letters: String) {
    WEEK("W"), MONTH("M"), HALF_YEAR("6M"), YEAR("Y");

    /** Every range ends on the newest day. */
    fun start(last: Long): Long = LocalDate.ofEpochDay(last).run {
        when (this@ChartRange) {
            WEEK -> minusDays(6)
            MONTH -> minusMonths(1)
            HALF_YEAR -> minusMonths(6)
            YEAR -> minusYears(1)
        }
    }.toEpochDay()

    companion object {
        /** The narrowest that holds every day. */
        fun opening(days: List<Long>): ChartRange = if (days.isEmpty()) YEAR else entries.find { it.start(days.max()) <= days.min() } ?: YEAR
    }
}

// health-core's `chart-view.ts`, held to `chart-view-cases.json`.

fun chartLength(window: Long): Double = window + max(1.0, window / 30.0)

fun chartDayAt(at: Double, days: List<Long>, start: Double, length: Double): Long? =
    days.filter { it >= start && it <= start + length }.minByOrNull { abs(it + 0.5 - at) }

fun chartLabels(day: Double, start: Double, length: Double): Boolean = (length * 0.06).let { edge -> day >= start + edge && day <= start + length - edge }

fun chartRoom(values: List<Double>): TrendRange? {
    val low = values.minOrNull() ?: return null
    val high = values.max()
    val middle = (low + high) / 2
    val half = abs(low + high) / 2 * 0.05
    return if (low < high && high - low < 2 * half) TrendRange(middle - half, middle + half) else null
}

/** health-core's `dayWhen`, held to `chart-days-cases.json`. Null for any day but today and yesterday. */
fun ResolvedWords.whenOf(day: String, now: LocalDate): String? = when (day) {
    "$now" -> phoneWord("common.today")
    "${now.minusDays(1)}" -> phoneWord("common.yesterday")
    else -> null
}
