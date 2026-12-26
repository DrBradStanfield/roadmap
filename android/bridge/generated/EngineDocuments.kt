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


@Serializable
data class DocumentFile(
    val name: String,
    val mimeType: String,
    val previewName: String? = null
)

@Serializable(with = ShelfBlockSerializer::class)
sealed interface ShelfBlock {

    @Serializable
    @SerialName("heading")
    data class Heading(
        val level: Long,
        val text: String
    ) : ShelfBlock

    @Serializable
    @SerialName("paragraph")
    data class Paragraph(
        val text: String
    ) : ShelfBlock

    @Serializable
    @SerialName("bullets")
    data class Bullets(
        val items: List<String>
    ) : ShelfBlock

    @Serializable
    @SerialName("numbered")
    data class Numbered(
        val items: List<ShelfNumberedItem>
    ) : ShelfBlock

    @Serializable
    @SerialName("table")
    data class Table(
        val rows: List<List<String>>
    ) : ShelfBlock

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : ShelfBlock
}

/** ShelfBlock read and written by its "kind": a tag this build does not list reads as Unknown. */
object ShelfBlockSerializer : KSerializer<ShelfBlock> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("ShelfBlock")
    override fun deserialize(decoder: Decoder): ShelfBlock {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        val strategy = when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "heading" -> ShelfBlock.Heading.serializer()
            "paragraph" -> ShelfBlock.Paragraph.serializer()
            "bullets" -> ShelfBlock.Bullets.serializer()
            "numbered" -> ShelfBlock.Numbered.serializer()
            "table" -> ShelfBlock.Table.serializer()
            else -> ShelfBlock.Unknown.serializer()
        }
        return input.json.decodeFromJsonElement(strategy, element)
    }
    override fun serialize(encoder: Encoder, value: ShelfBlock) {
        val output = encoder as JsonEncoder
        val (tag, body) = when (value) {
            is ShelfBlock.Heading -> "heading" to output.json.encodeToJsonElement(ShelfBlock.Heading.serializer(), value)
            is ShelfBlock.Paragraph -> "paragraph" to output.json.encodeToJsonElement(ShelfBlock.Paragraph.serializer(), value)
            is ShelfBlock.Bullets -> "bullets" to output.json.encodeToJsonElement(ShelfBlock.Bullets.serializer(), value)
            is ShelfBlock.Numbered -> "numbered" to output.json.encodeToJsonElement(ShelfBlock.Numbered.serializer(), value)
            is ShelfBlock.Table -> "table" to output.json.encodeToJsonElement(ShelfBlock.Table.serializer(), value)
            is ShelfBlock.Unknown -> value.kind to output.json.encodeToJsonElement(ShelfBlock.Unknown.serializer(), value)
        }
        output.encodeJsonElement(JsonObject(mapOf("kind" to JsonPrimitive(tag)) + body.jsonObject))
    }
}

@Serializable
data class ShelfDocument(
    val id: String,
    val title: String,
    val typeLabel: String,
    val day: String? = null,
    val content: String,
    val blocks: List<ShelfBlock>? = null,
    val sourceFileName: String? = null,
    val original: DocumentFile? = null
)

@Serializable
data class ShelfDocuments(
    val scans: List<ShelfDocument>,
    val others: List<ShelfDocument>
)

@Serializable
data class ShelfNumberedItem(
    val marker: String,
    val text: String
)

@Serializable
data class TopicBand(
    val light: String,
    val dark: String
)

@Serializable
data class TopicLabel(
    val topic: String,
    val title: String,
    val shortcut: String,
    val band: TopicBand? = null,
    val tint: TopicBand? = null
)
