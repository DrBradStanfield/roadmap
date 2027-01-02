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


@Serializable(with = MoveTestAnswerSerializer::class)
sealed interface MoveTestAnswer {

    @Serializable
    @SerialName("eligible")
    data class Eligible(
        val rowIds: kotlin.collections.List<String>,
        val title: String
    ) : MoveTestAnswer

    @Serializable
    @SerialName("preview")
    data class Preview(
        val from: String,
        val to: String,
        val question: String,
        val rows: kotlin.collections.List<MoveTestRow>,
        val report: String? = null,
        val clashes: kotlin.collections.List<MoveTestClash>,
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

/** MoveTestAnswer read by its "kind": a tag this build does not list reads as Unknown. */
object MoveTestAnswerSerializer : JsonContentPolymorphicSerializer<MoveTestAnswer>(MoveTestAnswer::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<MoveTestAnswer> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "eligible" -> MoveTestAnswer.Eligible.serializer()
            "preview" -> MoveTestAnswer.Preview.serializer()
            "saved" -> MoveTestAnswer.Saved.serializer()
            "changed" -> MoveTestAnswer.Changed.serializer()
            "invalid" -> MoveTestAnswer.Invalid.serializer()
            else -> MoveTestAnswer.Unknown.serializer()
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
data class OnboardingAnswerResult(
    val message: String?,
    val editJson: String?,
    val canContinue: Boolean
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
    val ids: kotlin.collections.List<String>,
    val body: String
)

@Serializable(with = RemoveValueAnswerSerializer::class)
sealed interface RemoveValueAnswer {

    @Serializable
    @SerialName("offer")
    data class Offer(
        val values: kotlin.collections.List<RemovableValue>,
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

/** RemoveValueAnswer read by its "kind": a tag this build does not list reads as Unknown. */
object RemoveValueAnswerSerializer : JsonContentPolymorphicSerializer<RemoveValueAnswer>(RemoveValueAnswer::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<RemoveValueAnswer> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "offer" -> RemoveValueAnswer.Offer.serializer()
            "saved" -> RemoveValueAnswer.Saved.serializer()
            "changed" -> RemoveValueAnswer.Changed.serializer()
            else -> RemoveValueAnswer.Unknown.serializer()
        }
}

@Serializable
data class TypedEntryResult(
    val message: String?,
    val editJson: String?,
    val canSave: Boolean
)
