package com.drstanfield.healthroadmap.healthconnect

import java.time.Instant

internal class FakeLiveReader(
    var rows: Readings,
    private val answer: Grants,
    var status: Availability = Availability.Available,
) : LiveReader {
    var allowed: Grants = emptySet()

    var beforeStatus: suspend () -> Unit = {}
    var beforeRead: suspend (Grants) -> Unit = {}
    var beforeRevoke: suspend () -> Unit = {}
    var check: (Grants) -> Grants = { it }
    lateinit var range: java.time.Duration
    val calls = mutableListOf<String>()

    override suspend fun availability(): Availability {
        calls += "availability"
        beforeStatus()
        return status
    }
    override suspend fun grants() = check(allowed).also { calls += "grants" }
    suspend fun request(metrics: Grants): Grants {
        allowed = answer intersect metrics
        return allowed
    }

    override suspend fun read(metrics: Grants, from: Instant, until: Instant): Readings {
        range = java.time.Duration.between(from, until)
        calls += "read"
        beforeRead(metrics)
        (metrics - allowed).firstOrNull()?.let { throw LostGrant(it) }
        return Readings(metrics.associateWith { metric -> rows[metric].filter { it.at >= from && it.at < until } }, rows.only(metrics).sleep)
    }

    override suspend fun revoke() {
        beforeRevoke()
        allowed = emptySet()
    }
}
