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

internal class Readings(rows: Map<Metric, List<LivePoint>>) : Unprinted() {
    private val held = rows.mapValues { it.value.toList() }

    operator fun get(metric: Metric) = held[metric].orEmpty()
    fun only(grants: Grants) = Readings(held.filterKeys { it in grants })
    fun empty() = held.values.all { it.isEmpty() }
}

internal interface LiveReader {
    suspend fun availability(): Availability
    suspend fun grants(): Grants
    suspend fun request(metrics: Grants): Grants
    suspend fun read(metrics: Grants, from: Instant, until: Instant): Readings
    suspend fun revoke()
}
