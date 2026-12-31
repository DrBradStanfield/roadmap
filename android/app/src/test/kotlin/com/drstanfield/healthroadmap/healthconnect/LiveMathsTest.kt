package com.drstanfield.healthroadmap.healthconnect

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class LiveMathsTest {
    @Serializable
    private class Table(val liveDisplay: LiveMaths, val liveCases: Cases)

    @Serializable
    private class Cases(
        val nights: List<Night>,
        val overlaps: List<Overlap>,
        val summaries: List<Summary>,
        val trends: List<Trend>,
    )

    @Serializable
    private class Night(val instant: String, val zone: String, val result: String)

    @Serializable
    private class Overlap(val intervals: List<List<Double>>, val seconds: Double)

    @Serializable
    private class Summary(val values: List<Double?>, val total: Double?, val average: Double?, val asleep: Double?)

    @Serializable
    private class Trend(val days: List<Long>, val selected: List<Long>)

    @Test fun sharedCasesUS83AC22() {
        val source = checkNotNull(javaClass.getResource("/shared-constants.json")).readText()
        val table = Json { ignoreUnknownKeys = true }.decodeFromString<Table>(source)
        val maths = table.liveDisplay
        for (row in table.liveCases.nights) {
            val start = Instant.parse(row.instant).atZone(ZoneId.of(row.zone))
            assertEquals(row.result, maths.nightDay(start).toString())
        }
        for (row in table.liveCases.overlaps) {
            assertEquals(row.seconds, maths.covered(row.intervals.map { it.first() to it.last() }), 0.0)
        }
        for (row in table.liveCases.summaries) {
            assertEquals(row.total, maths.summaries.getValue("total").apply(row.values))
            assertEquals(row.average, maths.summaries.getValue("average").apply(row.values))
            assertEquals(row.asleep, maths.summaries.getValue("asleep").apply(row.values))
        }
        val zone = ZoneId.of("America/New_York")
        val today = LocalDate.of(2026, 3, 15)
        for (row in table.liveCases.trends) {
            val held = row.days.map { LivePoint(today.minusDays(it).atStartOfDay(zone).toInstant(), it.toDouble()) }
            assertEquals(row.selected, maths.trend(held, today, zone).map { it.value.toLong() })
        }
    }
}
