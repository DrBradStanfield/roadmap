package com.drstanfield.healthroadmap.healthconnect

import com.drstanfield.healthroadmap.health.ChartEvent
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import org.junit.Assert.*
import org.junit.Test

class FitnessTest {
    private fun source(name: String) = checkNotNull(javaClass.getResource("/$name.json")).readText()
    private val table = LiveTable(source("shared-constants"), source("fitness-rules"))
    private val zone = ZoneId.of("America/New_York")
    private val today = LocalDate.of(2026, 3, 8)
    private fun measure(key: Metric) = Fitness(table, table.display.measures.first { it.metric == key }, Locale.US, zone)
    private fun at(back: Long, hour: Int, value: Double) =
        LivePoint(today.minusDays(back).atTime(hour, 0).atZone(zone).toInstant(), value)
    private val rows = listOf(at(0, 4, Math.PI), at(2, 0, 0.0), at(0, 1, Math.PI))

    @Test fun rangesAndSelectionUS83AC22() {
        val chart = FitnessChart(measure(Metric.steps), rows, "W", today)
        val initial = FitnessView.Opening("W")
        val window = chart.window(initial)
        val moved = transition(initial, FitnessEvent.Move(window, ChartEvent.Read(0)))
        val cases = listOf(
            Triple(initial, FitnessEvent.Pick("W"), initial),
            Triple(initial, FitnessEvent.Pick("D"), FitnessView.Opening("D")),
            Triple(moved, FitnessEvent.Pick("W"), moved),
            Triple(moved, FitnessEvent.Pick("M"), FitnessView.Opening("M")),
            Triple(initial, FitnessEvent.ClearSelection, initial),
            Triple(moved, FitnessEvent.ClearSelection, FitnessView.Viewing("W", window.view)),
        )
        for ((from, event, expected) in cases) assertEquals(expected, transition(from, event))
        assertEquals(24.0, window.length, 0.0)
        assertEquals(today.minusDays(2).toEpochDay(), chart.window(moved).marked)
        val held = transition(initial, FitnessEvent.Move(window, ChartEvent.Held(today.toEpochDay().toDouble())))
        assertEquals(today.toEpochDay(), chart.window(held).held)
        val released = transition(held, FitnessEvent.Move(chart.window(held), ChartEvent.Released))
        assertNull(chart.window(released).held)
    }

    @Test fun summaryUsesOnlyPopulatedBucketsIncludingZeroUS83AC22() {
        for (key in table.rules.fitness.keys) {
            val metric = measure(Metric.valueOf(key))
            for (span in table.display.ranges) {
                val chart = FitnessChart(metric, rows, span.range, today)
                val window = chart.window(FitnessView.Opening(span.range))
                val result = chart.headline(window, metric.summary(span.range))
                val expected = (if (key == Metric.steps.name) Math.PI * 2 else Math.PI) /
                    (if (span.range == "D") 1 else 2)
                assertTrue(result == expected)
                assertTrue(chart.data.rows.isEmpty())
                if (span.range == "D") {
                    assertEquals(23.0, window.length, 0.0)
                    val moved = transition(FitnessView.Opening("D"), FitnessEvent.Move(window, ChartEvent.Moved(24.0)))
                    assertNull(chart.headline(chart.window(moved), metric.summary("D")))
                }
            }
        }
    }

    @Test fun previousDayOpensAtMidnightUS83AC22() {
        val chart = FitnessChart(measure(Metric.steps), listOf(at(2, 17, Math.E)), "D", today)
        val window = chart.window(FitnessView.Opening("D"))
        assertEquals(24.0, window.length, 0.0)
        assertEquals(today.minusDays(2).atStartOfDay(zone).toEpochSecond() / 3600, window.start.toLong())
    }

    @Test fun repeatedHoursStaySeparateUS83AC22() {
        val day = LocalDate.of(2026, 11, 1)
        val hour = day.atTime(1, 0).atZone(zone)
        val repeated = listOf(hour, hour.withLaterOffsetAtOverlap()).map { LivePoint(it.toInstant(), Math.E) }
        val chart = FitnessChart(measure(Metric.steps), repeated, "D", day)
        assertEquals(25L, checkNotNull(chart.data.live).length)
        assertEquals(2, chart.data.days.distinct().size)
    }

    @Test fun scrolledDayUsesItsOwnHoursUS83AC22() {
        for ((day, hours) in listOf(today to 23, LocalDate.of(2026, 11, 1) to 25)) {
            val point = LivePoint(day.atStartOfDay(zone).toInstant(), Math.PI)
            val chart = FitnessChart(measure(Metric.steps), listOf(point, LivePoint(day.plusDays(1).atStartOfDay(zone).toInstant(), Math.PI)), "D", day.plusDays(1))
            val opening = FitnessView.Opening("D")
            val moved = transition(opening, FitnessEvent.Move(chart.window(opening), ChartEvent.Moved(hours.toDouble())))
            assertEquals(hours.toDouble(), chart.window(moved).length, 0.0)
        }
    }
}
