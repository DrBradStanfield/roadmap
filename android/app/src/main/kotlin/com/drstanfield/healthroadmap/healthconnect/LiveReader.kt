package com.drstanfield.healthroadmap.healthconnect

import com.drstanfield.healthroadmap.entry.Unprinted
import java.time.Instant

internal enum class Metric { sleep, vo2Max, restingHeartRate, steps }
internal typealias Grants = Set<Metric>

internal sealed interface Availability {
    data object Available : Availability
    enum class Missing : Availability { Install, Update, Unsupported }
}

internal class LivePoint(val at: Instant, val value: Double) : Unprinted()

internal class SleepStage(val start: Instant, val end: Instant, val type: Int) : Unprinted()
internal class SleepSession(
    val start: Instant, val end: Instant, val offset: java.time.ZoneOffset?, val stages: List<SleepStage>, val source: String = "",
) : Unprinted()

internal class Readings(rows: Map<Metric, List<LivePoint>>, sessions: List<SleepSession> = emptyList()) : Unprinted() {
    val sleep = sessions.toList()
    private val held = rows.mapValues { it.value.toList() }

    operator fun get(metric: Metric) = held[metric].orEmpty()
    fun only(grants: Grants) = Readings(held.filterKeys { it in grants }, if (Metric.sleep in grants) sleep else emptyList())
    fun empty() = sleep.isEmpty() && held.values.all { it.isEmpty() }
}

internal interface LiveReader {
    suspend fun availability(): Availability
    suspend fun grants(): Grants
    suspend fun read(metrics: Grants, from: Instant, until: Instant): Readings
    suspend fun revoke()
}
