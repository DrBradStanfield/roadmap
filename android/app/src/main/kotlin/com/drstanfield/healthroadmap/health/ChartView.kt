package com.drstanfield.healthroadmap.health

import kotlin.math.max

/** What a chart shows: the range picked, how many days back it is moved from the newest, and what is marked. `newest` is the day it was moved from. */
data class ChartView(val newest: Long? = null, val picked: ChartRange? = null, val back: Double = 0.0, val marked: Marked? = null)

sealed interface Marked {
    /** Under a finger, which hides the headline. */
    data class Held(val day: Long) : Marked

    /** Read out by TalkBack: a place in the chart's rows, oldest first. */
    data class Read(val place: Int) : Marked
}

sealed interface ChartEvent {
    data class Picked(val range: ChartRange) : ChartEvent

    /** By this many days, back in time when above 0. */
    data class Moved(val days: Double) : ChartEvent

    /** A finger rests at this place in time. */
    data class Held(val at: Double) : ChartEvent
    data object Released : ChartEvent
    data class Read(val place: Int) : ChartEvent
}

/** The part of a chart in view, in days. A newer value than the one it was moved from brings it back to the end. */
class ChartWindow(val chart: ChartData, kept: ChartView, span: ((Long) -> Long)? = null) {
    val range = kept.picked ?: chart.opening
    private val opens = chart.live?.let { it.end - it.length + 1 } ?: range.start(chart.newest)
    val furthest = max(0L, opens - chart.first).toDouble()
    /** A value removed can leave less to move over. */
    val view = if (kept.newest == chart.newest) kept.copy(back = kept.back.coerceAtMost(furthest)) else ChartView(chart.newest, kept.picked)
    val start = opens - view.back
    val length = (span?.invoke(kotlin.math.ceil(start - 0.5).toLong()) ?: chart.live?.length)?.toDouble()
        ?: chartLength(chart.newest - opens)

    /** The middle of a day: 0 at the left of the chart, 1 at its right. */
    fun place(day: Long): Double = (day + 0.5 - start) / length

    val held: Long? get() = (view.marked as? Marked.Held)?.day

    /** What TalkBack is at, the newest until it moves. */
    val reading: Int get() {
        val last = chart.places.lastIndex
        (view.marked as? Marked.Read)?.let { return it.place.coerceAtMost(last) }
        if (chart.live == null) return last
        return last - chart.places.indexOfFirst { place(it) in 0.0..<1.0 }.coerceAtLeast(0)
    }
    val read get() = chart.rows[chart.places.lastIndex - reading]
    val marked: Long? get() = if (view.marked is Marked.Read) chart.places[chart.places.lastIndex - reading] else held

    fun on(event: ChartEvent): ChartView = when (event) {
        is ChartEvent.Picked -> if (event.range == range) view.copy(picked = range) else ChartView(chart.newest, event.range)
        is ChartEvent.Moved -> view.copy(back = (view.back + event.days).coerceIn(0.0, furthest))
        is ChartEvent.Held -> view.copy(marked = chartDayAt(event.at, chart.days, start, length)?.let(Marked::Held))
        ChartEvent.Released -> if (held == null) view else view.copy(marked = null)
        is ChartEvent.Read -> Marked.Read(event.place.coerceIn(chart.places.indices)).let { next ->
            val day = chart.places[chart.places.lastIndex - next.place]
            // Its point stands in the middle of its day.
            val moved = if (day < start) start - day else minOf(0.0, start + length - (day + 1))
            view.copy(back = (view.back + moved).coerceIn(0.0, furthest), marked = next)
        }
    }
}
