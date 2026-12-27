// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.KSerializer
import kotlinx.serialization.KeepGeneratedSerializer
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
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

/** ShelfBlock read by its "kind": a tag this build does not list reads as Unknown. */
object ShelfBlockSerializer : JsonContentPolymorphicSerializer<ShelfBlock>(ShelfBlock::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<ShelfBlock> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "heading" -> ShelfBlock.Heading.serializer()
            "paragraph" -> ShelfBlock.Paragraph.serializer()
            "bullets" -> ShelfBlock.Bullets.serializer()
            "numbered" -> ShelfBlock.Numbered.serializer()
            "table" -> ShelfBlock.Table.serializer()
            else -> ShelfBlock.Unknown.serializer()
        }
}

@Serializable(with = ShelfDocumentLenientSerializer::class)
@KeepGeneratedSerializer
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

internal object ShelfDocumentLenientSerializer : KSerializer<ShelfDocument> {
    private val generated = ShelfDocument.generatedSerializer()
    override val descriptor: SerialDescriptor = generated.descriptor
    override fun serialize(encoder: Encoder, value: ShelfDocument) = generated.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): ShelfDocument {
        val json = decoder as? JsonDecoder ?: return generated.deserialize(decoder)
        val element = json.decodeJsonElement()
        val obj = element as? JsonObject ?: return json.json.decodeFromJsonElement(generated, element)
        val blocks = obj["blocks"]
        if (blocks == null || blocks is JsonNull) return json.json.decodeFromJsonElement(generated, obj)
        val kept = readBlocks(json.json, blocks)
        val cleaned = if (kept == null) JsonObject(obj - "blocks") else JsonObject(obj + ("blocks" to kept))
        return json.json.decodeFromJsonElement(generated, cleaned)
    }
}

@Serializable(with = ShelfDocumentsLenientSerializer::class)
@KeepGeneratedSerializer
data class ShelfDocuments(
    val scans: List<ShelfDocument>,
    val others: List<ShelfDocument>
)

internal object ShelfDocumentsLenientSerializer : KSerializer<ShelfDocuments> {
    private val generated = ShelfDocuments.generatedSerializer()
    override val descriptor: SerialDescriptor = generated.descriptor
    override fun serialize(encoder: Encoder, value: ShelfDocuments) = generated.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): ShelfDocuments {
        val json = decoder as? JsonDecoder ?: return generated.deserialize(decoder)
        val element = json.decodeJsonElement()
        val obj = element as? JsonObject ?: return json.json.decodeFromJsonElement(generated, element)
        val rows = buildJsonObject {
            for (key in listOf("scans", "others")) put(key, readRows(json.json, obj[key]))
        }
        return json.json.decodeFromJsonElement(generated, rows)
    }
}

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

private fun readRows(json: Json, rows: JsonElement?): JsonArray =
    JsonArray((rows as? JsonArray).orEmpty().filter { runCatching { json.decodeFromJsonElement(ShelfDocument.serializer(), it) }.isSuccess })

private fun readBlocks(json: Json, blocks: JsonElement?): JsonArray? {
    val rows = blocks as? JsonArray ?: return null
    val read = rows.map { runCatching { json.decodeFromJsonElement(ShelfBlock.serializer(), it) }.getOrNull() }
    return if (read.any { it == null || it is ShelfBlock.Unknown }) null else rows
}
