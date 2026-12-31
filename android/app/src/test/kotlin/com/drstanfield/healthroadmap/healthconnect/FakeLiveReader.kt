package com.drstanfield.healthroadmap.healthconnect

import java.time.Instant

internal class FakeLiveReader(
    private val rows: Readings,
    private val answer: Grants,
    private val status: Availability = Availability.Available,
) : LiveReader {
    private var allowed: Grants = emptySet()

    override suspend fun availability() = status
    override suspend fun grants() = allowed
    override suspend fun request(metrics: Grants): Grants {
        allowed = answer intersect metrics
        return allowed
    }

    override suspend fun read(metrics: Grants, from: Instant, until: Instant): Readings {
        if (!allowed.containsAll(metrics)) throw SecurityException()
        return Readings(metrics.associateWith { metric -> rows[metric].filter { it.at >= from && it.at < until } })
    }

    override suspend fun revoke() {
        allowed = emptySet()
    }
}
