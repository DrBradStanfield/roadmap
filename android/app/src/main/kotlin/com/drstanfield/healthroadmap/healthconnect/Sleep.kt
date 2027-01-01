package com.drstanfield.healthroadmap.healthconnect

import androidx.health.connect.client.records.SleepSessionRecord as Record
import com.drstanfield.healthroadmap.entry.Unprinted
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.serialization.Serializable

@Serializable
internal class SleepRules(
    val unstaged: String, val rankSourcesBy: List<String>, val rows: List<String>,
    val headlines: List<SleepHeadline>, val stageSummary: String,
)

@Serializable
internal class SleepHeadline(val field: String, val draw: List<String>, val title: String, val average: String, val summary: String)

internal class Segment(val source: String, val type: String, val group: String, val start: Long, val end: Long) : Unprinted()
internal class SleepTotal(val rule: SleepHeadline, val seconds: Double, val stages: Map<String, Double>) : Unprinted()
internal class Night(val day: LocalDate, val total: SleepTotal, val segments: List<Segment>) : Unprinted()

private val types = mapOf(
    Record.STAGE_TYPE_LIGHT to "light", Record.STAGE_TYPE_DEEP to "deep", Record.STAGE_TYPE_REM to "rem",
    Record.STAGE_TYPE_SLEEPING to "sleeping", Record.STAGE_TYPE_AWAKE to "awake", Record.STAGE_TYPE_AWAKE_IN_BED to "awakeInBed",
)

internal class Sleep(table: LiveTable) {
    private val rules = table.rules.sleep
    private val maths = table.display

    private fun segments(row: SleepSession): List<Segment> {
        if (row.stages.isEmpty()) return listOf(Segment(row.source, rules.unstaged, rules.unstaged, row.start.toEpochMilli(), row.end.toEpochMilli()))
        return row.stages.mapNotNull {
            val type = types[it.type] ?: return@mapNotNull null
            val group = maths.stages[type] ?: return@mapNotNull null
            if (it.end <= it.start) null else Segment(row.source, type.takeIf(rules.rankSourcesBy::contains) ?: group,
                group, it.start.toEpochMilli(), it.end.toEpochMilli())
        }
    }

    fun nights(rows: List<SleepSession>, zone: ZoneId, today: LocalDate): List<Night> {
        val days = sortedMapOf<LocalDate, MutableList<Segment>>()
        for (row in rows) {
            if (row.end <= row.start) continue
            for (segment in segments(row)) {
                val start = Instant.ofEpochMilli(segment.start).atZone(row.offset ?: zone)
                val day = maths.nightDay(start)
                if (day <= today) days.getOrPut(day) { mutableListOf() }.add(segment)
            }
        }
        return days.mapNotNull { (day, held) -> night(day, held) }
    }

    private fun unspecified(segment: Segment): Segment {
        if (segment.type != rules.unstaged) return segment
        val group = maths.stages.getValue("sleeping")
        return Segment(segment.source, group, group, segment.start, segment.end)
    }

    private fun length(rows: List<Segment>) = maths.covered(rows.map { it.start.toDouble() to it.end.toDouble() }) / 1000

    private fun night(day: LocalDate, all: List<Segment>): Night? {
        val source = all.filter { it.type in rules.rankSourcesBy }.groupBy { it.source }.toSortedMap()
            .maxByOrNull { length(it.value) }?.key
        val chosen = if (source == null) all else all.filter { it.source == source }.map(::unspecified)
        for (rule in rules.headlines) {
            val duration = length(chosen.filter { it.group == rule.field })
            if (duration <= 0) continue
            val stages = if (source == null) emptyMap() else rules.rows.associateWith { key -> length(chosen.filter { it.type == key }) }
            val drawn = chosen.filter { it.group in rule.draw }
            return Night(day, SleepTotal(rule, duration, stages), drawn)
        }
        return null
    }

    fun average(nights: List<Night>): SleepTotal? {
        for (rule in rules.headlines) {
            val held = nights.map { it.total }.filter { it.rule == rule }
            val duration = maths.summaries.getValue(rule.summary).apply(held.map { it.seconds }) ?: continue
            val stages = rules.rows.mapNotNull { key ->
                maths.summaries.getValue(rules.stageSummary).apply(held.map { it.stages[key] })?.let { key to it }
            }.toMap()
            return SleepTotal(rule, duration, stages)
        }
        return null
    }
}
