package com.drstanfield.healthroadmap.healthconnect

import androidx.health.connect.client.records.SleepSessionRecord as Record
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class SleepTest {
    private fun source(name: String) = checkNotNull(javaClass.getResource("/$name.json")).readText()
    private val table = LiveTable(source("shared-constants"), source("fitness-rules"))
    private val sleep = Sleep(table)
    private val zone = ZoneId.of("America/New_York")

    @Serializable private class Cases(val today: String, val table: List<Case>)
    @Serializable private class Case(val rows: List<Row>, val nights: List<Result>, val average: Result?)
    @Serializable private class Row(val source: String, val start: Long, val end: Long, val day: String, val stages: List<Stage>)
    @Serializable private class Stage(val type: String, val start: Long, val end: Long)
    @Serializable private class Result(val day: String = "", val field: String, val duration: Double, val stages: Map<String, Double>)

    private val types = mapOf(
        "light" to Record.STAGE_TYPE_LIGHT, "deep" to Record.STAGE_TYPE_DEEP, "rem" to Record.STAGE_TYPE_REM,
        "sleeping" to Record.STAGE_TYPE_SLEEPING, "awake" to Record.STAGE_TYPE_AWAKE,
        "awakeInBed" to Record.STAGE_TYPE_AWAKE_IN_BED, "outOfBed" to Record.STAGE_TYPE_OUT_OF_BED,
        "unknown" to Record.STAGE_TYPE_UNKNOWN,
    )

    @Test fun sharedNightsUS83AC22() {
        val cases = Json { ignoreUnknownKeys = true }.decodeFromString<Cases>(source("sleep-cases"))
        val today = LocalDate.parse(cases.today)
        for (case in cases.table) {
            val rows = case.rows.map { row ->
                val start = Instant.ofEpochSecond(row.start).atZone(zone)
                val shift = start.with(LocalDate.parse(row.day)).toEpochSecond() - row.start
                fun at(seconds: Long) = Instant.ofEpochSecond(seconds + shift)
                SleepSession(at(row.start), at(row.end), null, row.stages.map {
                    SleepStage(at(it.start), at(it.end), types.getValue(it.type))
                }, row.source)
            }
            val nights = sleep.nights(rows, zone, today)
            assertTrue(case.nights.size == nights.size)
            val average = sleep.average(nights)
            assertTrue(case.average?.duration == average?.seconds)
            assertTrue(case.average?.field == average?.rule?.field)
            assertTrue(case.average?.stages == average?.stages)
            for ((expected, actual) in case.nights.zip(nights)) {
                assertTrue(expected.day == actual.day.toString())
                assertTrue(expected.field == actual.total.rule.field)
                assertTrue(expected.duration == actual.total.seconds)
                assertTrue(expected.stages == actual.total.stages)
            }
        }
    }

    @Test fun rangeAndNavigationUS83AC22() {
        val latest = FitnessView.Opening(table.rules.hourly)
        val earlier = FitnessView.Earlier(latest.range, 1)
        val week = FitnessView.Opening("W")
        val cases = listOf(
            Triple(latest, FitnessEvent.NightAt(1, 1), earlier),
            Triple(earlier, FitnessEvent.ClearSelection, earlier),
            Triple(earlier, FitnessEvent.NightAt(2, 1), earlier),
            Triple(earlier, FitnessEvent.NightAt(0, 1), latest),
            Triple(earlier, FitnessEvent.Pick(latest.range), earlier),
            Triple(earlier, FitnessEvent.Pick(week.range), week),
            Triple(week, FitnessEvent.Pick(latest.range), latest),
        )
        for ((from, event, expected) in cases) assertEquals(expected, transition(from, event))
    }
}
