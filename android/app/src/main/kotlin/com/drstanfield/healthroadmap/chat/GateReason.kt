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

    // Sentence references only until shared copy is available.
    val sentence get() = when (this) {
        TryAgainLater -> Sentence.Unavailable
        LimitReached -> Sentence.DailyLimit
        NewKeyNextTap -> Sentence.UnsignedRequest
        CannotProvePhone -> Sentence.PhoneProofGap
        BadRequest -> Sentence.BadRequestGap
    }

    enum class Sentence {
        Unavailable, // AppAttestClient.swift:161
        DailyLimit, // AppAttestClient.swift:56 via app-gate.server.ts:91
        UnsignedRequest, // AppAttestClient.swift:56 via app-gate.server.ts:84
        PhoneProofGap, BadRequestGap
    }
}
