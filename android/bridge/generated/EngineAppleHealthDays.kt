// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)
@file:UseSerializers(StrictLongSerializer::class, StrictDoubleSerializer::class, StrictBooleanSerializer::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.UseSerializers
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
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

/** AppleHealthDaysAnswer read by its "kind": a tag this build does not list reads as Unknown. */
object AppleHealthDaysAnswerSerializer : JsonContentPolymorphicSerializer<AppleHealthDaysAnswer>(AppleHealthDaysAnswer::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<AppleHealthDaysAnswer> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "off" -> AppleHealthDaysAnswer.Off.serializer()
            "mine" -> AppleHealthDaysAnswer.Mine.serializer()
            "other" -> AppleHealthDaysAnswer.Other.serializer()
            "recordChanged" -> AppleHealthDaysAnswer.RecordChanged.serializer()
            "erased" -> AppleHealthDaysAnswer.Erased.serializer()
            else -> AppleHealthDaysAnswer.Unknown.serializer()
        }
}
