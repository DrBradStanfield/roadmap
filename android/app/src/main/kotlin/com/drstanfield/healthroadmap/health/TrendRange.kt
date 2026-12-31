package com.drstanfield.healthroadmap.health

import kotlin.math.abs

/** health-core's `trendRange`, held to `trend-range-cases.json`: a small change never fills the picture. */
data class TrendRange(val low: Double, val high: Double) {
    /** 0 at the foot, 1 at the top. */
    fun place(value: Double): Float = ((value - low) / (high - low)).toFloat()

    companion object {
        /** `points` oldest first, at least one. */
        fun of(points: List<Double>): TrendRange {
            val low = points.min()
            val high = points.max()
            val span = maxOf(high - low, 0.1 * abs(points.last())).takeIf { it > 0 } ?: 1.0
            val middle = (low + high) / 2
            return TrendRange(middle - span / 2, middle + span / 2)
        }
    }
}
