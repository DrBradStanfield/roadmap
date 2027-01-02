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


@Serializable
data class DocumentFile(
    val name: String,
    val mimeType: String,
    val previewName: String? = null
)

@Serializable
data class FormOption(
    val value: String,
    val label: String,
    val disabled: Boolean? = null
)

@Serializable
data class HealthLayout(
    val topics: kotlin.collections.List<HealthLayoutTopic>,
    val shortcuts: kotlin.collections.List<String>,
    val notice: HealthLayoutNotice? = null,
    val disclaimer: String,
    val fdaLine: String? = null
)

@Serializable
data class HealthLayoutGroup(
    val heading: String? = null,
    val badge: String? = null,
    val category: String? = null,
    val lines: kotlin.collections.List<HealthLayoutLine>,
    val foot: String? = null
)

@Serializable(with = HealthLayoutLineSerializer::class)
sealed interface HealthLayoutLine {

    @Serializable
    @SerialName("row")
    data class Row(
        val id: String,
        val target: String? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("derived")
    data class Derived(
        val id: String,
        val opens: String,
        val label: String? = null,
        val target: String? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("suggestion")
    data class Suggestion(
        val id: String,
        val question: String? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("screening")
    data class Screening(
        val id: String,
        val title: String,
        val summary: String? = null,
        val due: String? = null,
        val line: String? = null,
        val suggestions: kotlin.collections.List<String>,
        val row: String? = null,
        val add: String? = null,
        val page: ScreeningPage? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("question")
    data class Question(
        val id: String
    ) : HealthLayoutLine

    @Serializable
    @SerialName("medicine")
    data class Medicine(
        val id: String,
        val add: String? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("supplement")
    data class Supplement(
        val id: String,
        val source: String,
        val heading: String? = null,
        val day: String? = null,
        val addDose: String? = null,
        val tick: SupplementSaved? = null,
        val asks: Boolean? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("stopped")
    data class Stopped(
        val id: String,
        val heading: String? = null,
        val day: String,
        val action: String,
        val addDose: String? = null
    ) : HealthLayoutLine

    @Serializable
    @SerialName("action")
    data class Action(
        val id: String,
        val label: String
    ) : HealthLayoutLine

    @Serializable
    @SerialName("slot")
    data class Slot(
        val id: String
    ) : HealthLayoutLine

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : HealthLayoutLine
}

/** HealthLayoutLine read by its "kind": a tag this build does not list reads as Unknown. */
object HealthLayoutLineSerializer : JsonContentPolymorphicSerializer<HealthLayoutLine>(HealthLayoutLine::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<HealthLayoutLine> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "row" -> HealthLayoutLine.Row.serializer()
            "derived" -> HealthLayoutLine.Derived.serializer()
            "suggestion" -> HealthLayoutLine.Suggestion.serializer()
            "screening" -> HealthLayoutLine.Screening.serializer()
            "question" -> HealthLayoutLine.Question.serializer()
            "medicine" -> HealthLayoutLine.Medicine.serializer()
            "supplement" -> HealthLayoutLine.Supplement.serializer()
            "stopped" -> HealthLayoutLine.Stopped.serializer()
            "action" -> HealthLayoutLine.Action.serializer()
            "slot" -> HealthLayoutLine.Slot.serializer()
            else -> HealthLayoutLine.Unknown.serializer()
        }
}

@Serializable
data class HealthLayoutNotice(
    val title: String,
    val text: String,
    val action: String? = null
)

@Serializable
data class HealthLayoutTopic(
    val id: String,
    val groups: kotlin.collections.List<HealthLayoutGroup>
)

@Serializable
data class LibraryLink(
    val id: String,
    val title: String,
    val label: String? = null
)

@Serializable
data class PhonePlanRows(
    val weightTarget: String? = null,
    val cholesterol: kotlin.collections.List<String>,
    val nonHdlOpens: String? = null,
    val egfrOpens: String? = null,
    val egfrHides: String? = null,
    val egfrOnPage: String? = null,
    val tilePages: kotlin.collections.Map<String, kotlin.collections.List<String>>,
    val listsPsa: Boolean? = null,
    val offersPsa: Boolean? = null
)

@Serializable
data class ScreeningPage(
    val latest: SheetTest? = null,
    val shown: kotlin.collections.List<String>,
    val followup: kotlin.collections.List<String>,
    val asked: kotlin.collections.List<String>,
    val past: kotlin.collections.List<SheetTest>,
    val methodQuestion: String? = null,
    val adds: Boolean,
    val tests: SheetChoices? = null,
    val seen: ScreeningSeen? = null,
    val guide: LibraryLink? = null
)

@Serializable
data class SheetChoices(
    val methods: kotlin.collections.List<FormOption>,
    val results: kotlin.collections.List<FormOption>,
    val resultQuestion: String
)

@Serializable
data class SheetTest(
    val id: String? = null,
    val method: String,
    val date: String,
    val result: String? = null,
    val line: String? = null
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
        val items: kotlin.collections.List<String>
    ) : ShelfBlock

    @Serializable
    @SerialName("numbered")
    data class Numbered(
        val items: kotlin.collections.List<ShelfNumberedItem>
    ) : ShelfBlock

    @Serializable
    @SerialName("table")
    data class Table(
        val rows: kotlin.collections.List<kotlin.collections.List<String>>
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

@Serializable
data class ShelfDocument(
    val id: String,
    val title: String,
    val typeLabel: String,
    val day: String? = null,
    val content: String,
    val blocks: kotlin.collections.List<ShelfBlock>? = null,
    val sourceFileName: String? = null,
    val original: DocumentFile? = null
)

@Serializable
data class ShelfDocuments(
    val scans: kotlin.collections.List<ShelfDocument>,
    val others: kotlin.collections.List<ShelfDocument>
)

@Serializable
data class ShelfNumberedItem(
    val marker: String,
    val text: String
)

@Serializable
data class SupplementSaved(
    val key: String,
    val name: String,
    val dose: Double? = null,
    val unit: String? = null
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
