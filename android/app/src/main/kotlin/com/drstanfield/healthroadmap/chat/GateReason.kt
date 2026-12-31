package com.drstanfield.healthroadmap.chat

internal enum class GateReason {
    TryAgainLater, LimitReached, NewKeyNextTap, CannotProvePhone, BadRequest;

    companion object {
        fun from(reason: String?) = when (reason) {
            "unavailable", "storage", "status", "challenge" -> TryAgainLater
            "limit" -> LimitReached
            "duplicate", "unknown", "stale" -> NewKeyNextTap
            "attestation", "signature" -> CannotProvePhone
            "size", "format", "chain", "headers", "incomplete" -> BadRequest
            else -> TryAgainLater
        }
    }

    fun words(table: ChatTable) = table.words(name)
}
