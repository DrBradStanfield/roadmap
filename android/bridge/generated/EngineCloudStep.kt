// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable
@JsonClassDiscriminator("answer")
sealed interface CloudStep {

    @Serializable
    @SerialName("connection")
    data class Connection(
        val state: String,
        val provider: String?,
        val attempt: Long,
        val session: Long?,
        val firstConnect: Boolean,
        val signInKey: Long,
        val effects: kotlin.collections.List<CloudStepEffect>
    ) : CloudStep

    @Serializable
    @SerialName("status")
    data class Status(
        val status: String,
        val at: Double? = null,
        val problem: JsonElement? = null
    ) : CloudStep

    @Serializable
    @SerialName("leave")
    data class Leave(
        val state: String,
        val step: String
    ) : CloudStep

    @Serializable
    @SerialName("press")
    data class Press(
        val press: String,
        val acknowledging: Boolean
    ) : CloudStep

    @Serializable
    @SerialName("outcome")
    data class Outcome(
        val outcome: String?,
        val copied: Boolean
    ) : CloudStep
}

@Serializable
@JsonClassDiscriminator("type")
sealed interface CloudStepEffect {

    @Serializable
    @SerialName("refuse")
    data class Refuse(
        val message: String
    ) : CloudStepEffect

    @Serializable
    @SerialName("cancel")
    object Cancel : CloudStepEffect

    @Serializable
    @SerialName("keep")
    object Keep : CloudStepEffect

    @Serializable
    @SerialName("unkeep")
    object Unkeep : CloudStepEffect

    @Serializable
    @SerialName("showPhone")
    object ShowPhone : CloudStepEffect

    @Serializable
    @SerialName("showCloud")
    data class ShowCloud(
        val view: JsonElement
    ) : CloudStepEffect

    @Serializable
    @SerialName("remember")
    data class Remember(
        val provider: String
    ) : CloudStepEffect

    @Serializable
    @SerialName("open")
    data class Open(
        val attempt: Long,
        val firstConnect: Boolean,
        val mergePhone: Boolean
    ) : CloudStepEffect

    @Serializable
    @SerialName("closeSession")
    data class CloseSession(
        val attempt: Long
    ) : CloudStepEffect
}
