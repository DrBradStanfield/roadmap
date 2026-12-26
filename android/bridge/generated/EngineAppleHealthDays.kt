// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable(with = AppleHealthDaysAnswerSerializer::class)
sealed interface AppleHealthDaysAnswer {

    @Serializable
    @SerialName("off")
    object Off : AppleHealthDaysAnswer

    @Serializable
    @SerialName("mine")
    object Mine : AppleHealthDaysAnswer

    @Serializable
    @SerialName("other")
    object Other : AppleHealthDaysAnswer

    @Serializable
    @SerialName("recordChanged")
    object RecordChanged : AppleHealthDaysAnswer

    @Serializable
    @SerialName("erased")
    data class Erased(
        val warning: String
    ) : AppleHealthDaysAnswer

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : AppleHealthDaysAnswer
}

/** AppleHealthDaysAnswer read and written by its "kind": a tag this build does not list reads as Unknown. */
object AppleHealthDaysAnswerSerializer : KSerializer<AppleHealthDaysAnswer> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("AppleHealthDaysAnswer")
    override fun deserialize(decoder: Decoder): AppleHealthDaysAnswer {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        val strategy = when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "off" -> AppleHealthDaysAnswer.Off.serializer()
            "mine" -> AppleHealthDaysAnswer.Mine.serializer()
            "other" -> AppleHealthDaysAnswer.Other.serializer()
            "recordChanged" -> AppleHealthDaysAnswer.RecordChanged.serializer()
            "erased" -> AppleHealthDaysAnswer.Erased.serializer()
            else -> AppleHealthDaysAnswer.Unknown.serializer()
        }
        return input.json.decodeFromJsonElement(strategy, element)
    }
    override fun serialize(encoder: Encoder, value: AppleHealthDaysAnswer) {
        val output = encoder as JsonEncoder
        val (tag, body) = when (value) {
            is AppleHealthDaysAnswer.Off -> "off" to output.json.encodeToJsonElement(AppleHealthDaysAnswer.Off.serializer(), value)
            is AppleHealthDaysAnswer.Mine -> "mine" to output.json.encodeToJsonElement(AppleHealthDaysAnswer.Mine.serializer(), value)
            is AppleHealthDaysAnswer.Other -> "other" to output.json.encodeToJsonElement(AppleHealthDaysAnswer.Other.serializer(), value)
            is AppleHealthDaysAnswer.RecordChanged -> "recordChanged" to output.json.encodeToJsonElement(AppleHealthDaysAnswer.RecordChanged.serializer(), value)
            is AppleHealthDaysAnswer.Erased -> "erased" to output.json.encodeToJsonElement(AppleHealthDaysAnswer.Erased.serializer(), value)
            is AppleHealthDaysAnswer.Unknown -> value.kind to output.json.encodeToJsonElement(AppleHealthDaysAnswer.Unknown.serializer(), value)
        }
        output.encodeJsonElement(JsonObject(mapOf("kind" to JsonPrimitive(tag)) + body.jsonObject))
    }
}
