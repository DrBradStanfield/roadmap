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


@Serializable(with = MoveTestAnswerSerializer::class)
sealed interface MoveTestAnswer {

    @Serializable
    @SerialName("eligible")
    data class Eligible(
        val rowIds: List<String>,
        val title: String
    ) : MoveTestAnswer

    @Serializable
    @SerialName("preview")
    data class Preview(
        val from: String,
        val to: String,
        val question: String,
        val rows: List<MoveTestRow>,
        val report: String? = null,
        val clashes: List<MoveTestClash>,
        val success: String
    ) : MoveTestAnswer

    @Serializable
    @SerialName("saved")
    data class Saved(
        val record: String,
        val erase: String? = null
    ) : MoveTestAnswer

    @Serializable
    @SerialName("changed")
    data class Changed(
        val message: String
    ) : MoveTestAnswer

    @Serializable
    @SerialName("invalid")
    data class Invalid(
        val reason: String,
        val message: String
    ) : MoveTestAnswer

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : MoveTestAnswer
}

/** MoveTestAnswer read and written by its "kind": a tag this build does not list reads as Unknown. */
object MoveTestAnswerSerializer : KSerializer<MoveTestAnswer> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("MoveTestAnswer")
    override fun deserialize(decoder: Decoder): MoveTestAnswer {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        val strategy = when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "eligible" -> MoveTestAnswer.Eligible.serializer()
            "preview" -> MoveTestAnswer.Preview.serializer()
            "saved" -> MoveTestAnswer.Saved.serializer()
            "changed" -> MoveTestAnswer.Changed.serializer()
            "invalid" -> MoveTestAnswer.Invalid.serializer()
            else -> MoveTestAnswer.Unknown.serializer()
        }
        return input.json.decodeFromJsonElement(strategy, element)
    }
    override fun serialize(encoder: Encoder, value: MoveTestAnswer) {
        val output = encoder as JsonEncoder
        val (tag, body) = when (value) {
            is MoveTestAnswer.Eligible -> "eligible" to output.json.encodeToJsonElement(MoveTestAnswer.Eligible.serializer(), value)
            is MoveTestAnswer.Preview -> "preview" to output.json.encodeToJsonElement(MoveTestAnswer.Preview.serializer(), value)
            is MoveTestAnswer.Saved -> "saved" to output.json.encodeToJsonElement(MoveTestAnswer.Saved.serializer(), value)
            is MoveTestAnswer.Changed -> "changed" to output.json.encodeToJsonElement(MoveTestAnswer.Changed.serializer(), value)
            is MoveTestAnswer.Invalid -> "invalid" to output.json.encodeToJsonElement(MoveTestAnswer.Invalid.serializer(), value)
            is MoveTestAnswer.Unknown -> value.kind to output.json.encodeToJsonElement(MoveTestAnswer.Unknown.serializer(), value)
        }
        output.encodeJsonElement(JsonObject(mapOf("kind" to JsonPrimitive(tag)) + body.jsonObject))
    }
}

@Serializable
data class MoveTestClash(
    val heldId: String,
    val heading: String,
    val held: String,
    val moving: String
)

@Serializable
data class MoveTestRow(
    val id: String,
    val text: String
)

@Serializable
data class OtherUnitOffer(
    val unit: String,
    val question: String,
    val action: String
)

@Serializable
data class RemovableValue(
    val rowId: String,
    val ids: List<String>,
    val body: String
)

@Serializable(with = RemoveValueAnswerSerializer::class)
sealed interface RemoveValueAnswer {

    @Serializable
    @SerialName("offer")
    data class Offer(
        val values: List<RemovableValue>,
        val action: String,
        val title: String,
        val remove: String,
        val keep: String,
        val changed: String
    ) : RemoveValueAnswer

    @Serializable
    @SerialName("saved")
    data class Saved(
        val record: String,
        val erase: String? = null
    ) : RemoveValueAnswer

    @Serializable
    @SerialName("changed")
    data class Changed(
        val message: String
    ) : RemoveValueAnswer

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : RemoveValueAnswer
}

/** RemoveValueAnswer read and written by its "kind": a tag this build does not list reads as Unknown. */
object RemoveValueAnswerSerializer : KSerializer<RemoveValueAnswer> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("RemoveValueAnswer")
    override fun deserialize(decoder: Decoder): RemoveValueAnswer {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        val strategy = when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "offer" -> RemoveValueAnswer.Offer.serializer()
            "saved" -> RemoveValueAnswer.Saved.serializer()
            "changed" -> RemoveValueAnswer.Changed.serializer()
            else -> RemoveValueAnswer.Unknown.serializer()
        }
        return input.json.decodeFromJsonElement(strategy, element)
    }
    override fun serialize(encoder: Encoder, value: RemoveValueAnswer) {
        val output = encoder as JsonEncoder
        val (tag, body) = when (value) {
            is RemoveValueAnswer.Offer -> "offer" to output.json.encodeToJsonElement(RemoveValueAnswer.Offer.serializer(), value)
            is RemoveValueAnswer.Saved -> "saved" to output.json.encodeToJsonElement(RemoveValueAnswer.Saved.serializer(), value)
            is RemoveValueAnswer.Changed -> "changed" to output.json.encodeToJsonElement(RemoveValueAnswer.Changed.serializer(), value)
            is RemoveValueAnswer.Unknown -> value.kind to output.json.encodeToJsonElement(RemoveValueAnswer.Unknown.serializer(), value)
        }
        output.encodeJsonElement(JsonObject(mapOf("kind" to JsonPrimitive(tag)) + body.jsonObject))
    }
}
