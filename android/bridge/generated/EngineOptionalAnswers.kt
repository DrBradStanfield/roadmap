// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.
// contractHash: c0305d027f82ace7

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


sealed interface BpAdvance {
    object Advance : BpAdvance
    object Defer : BpAdvance
    object Stay : BpAdvance
    data class Unknown(val text: String) : BpAdvance

    companion object {
        fun read(text: String): BpAdvance = when (text) {
            "advance" -> Advance
            "defer" -> Defer
            "stay" -> Stay
            else -> Unknown(text)
        }
    }
}

sealed interface EraseHeldAnswer {
    object None : EraseHeldAnswer
    object Transient : EraseHeldAnswer
    object Definite : EraseHeldAnswer
    object DeliveryUnknown : EraseHeldAnswer
    object Expired : EraseHeldAnswer
    data class Unknown(val text: String) : EraseHeldAnswer

    companion object {
        fun read(text: String): EraseHeldAnswer = when (text) {
            "none" -> None
            "transient" -> Transient
            "definite" -> Definite
            "unknown" -> DeliveryUnknown
            "expired" -> Expired
            else -> Unknown(text)
        }
    }
}

@Serializable
data class LabSearchMatch(
    val name: String,
    val key: String,
    val kind: String,
    val units: List<String>
)

@Serializable
data class UploadLetter(
    val fileId: String,
    val fields: UploadLetterFields
)

@Serializable
data class UploadLetterFields(
    val contentMd: String
)

@Serializable
data class UploadLimits(
    val fileBytes: Long,
    val zipMembers: Long,
    val folderBytes: Long,
    val pdfPages: Long? = null,
    val textPageChars: Long? = null,
    val photoPx: Long? = null,
    val filesPerPick: Long? = null,
    val textPageThreshold: Long? = null,
    val pdfRenderScale: Double? = null,
    val pdfMaxRenderSide: Long? = null,
    val pdfJpegQuality: Double? = null
)

@Serializable
data class UploadSaveOutcome(
    val values: Long,
    val documents: Long,
    val archived: Long,
    val unstored: Long? = null,
    val skippedValues: Long? = null,
    val skippedLabValues: Long? = null,
    val refused: List<Map<String, String>>? = null
)

@Serializable
data class UploadSavePlan(
    val documents: List<UploadLetter>
)

@Serializable
data class UploadSaveResult(
    val ok: Boolean,
    val record: String? = null,
    val erase: String? = null,
    val message: String? = null,
    val outcome: UploadSaveOutcome? = null
)

@Serializable
data class UploadUsage(
    val known: Long? = null,
    val failedFinal: Long? = null,
    val firstReadSeconds: Long? = null
)

@Serializable
enum class UploadVerdict {
    @SerialName("keep") KEEP,
    @SerialName("tooLarge") TOO_LARGE,
    @SerialName("unsupported") UNSUPPORTED,
    @SerialName("hidden") HIDDEN
}

@Serializable
data class UploadVerdicts(
    val limits: UploadLimits,
    val files: List<UploadVerdict>,
    val zipMembers: List<UploadVerdict>,
    val fileTypes: Map<String, String>? = null
)

@Serializable
data class UploadView(
    val progress: UploadViewProgress? = null,
    val summary: String,
    val sections: List<UploadViewSection>,
    val sure: UploadViewSure? = null,
    val documents: UploadViewDocuments? = null,
    val files: UploadViewFiles,
    val notices: List<UploadViewFileLine>,
    val save: UploadViewSave,
    val stop: UploadViewStop? = null,
    val done: UploadViewDone? = null,
    val alreadySaved: String? = null,
    val phase: String? = null,
    val refused: String? = null,
    val closeEnabled: Boolean? = null,
    val doneLabel: String? = null,
    val engineError: String? = null,
    val editable: Boolean? = null,
    val reviewed: List<UploadViewReviewed>? = null
)

@Serializable
data class UploadViewDocument(
    val fileId: String,
    val title: String,
    val kind: String,
    val date: String,
    val dateKnown: Boolean,
    val kindKey: String? = null,
    val day: String? = null
)

@Serializable
data class UploadViewDocuments(
    val line: String,
    val rows: List<UploadViewDocument>,
    val kinds: List<UploadViewKind>? = null,
    val setDate: String? = null,
    val removeDate: String? = null
)

@Serializable
data class UploadViewDone(
    val line: String,
    val archived: String? = null,
    val unstored: String? = null,
    val skipped: List<String>? = null,
    val notSaved: List<String>? = null
)

@Serializable
data class UploadViewFileLine(
    val fileId: String,
    val name: String,
    val line: String
)

@Serializable
data class UploadViewFileRow(
    val fileId: String,
    val name: String,
    val status: String
)

@Serializable
data class UploadViewFiles(
    val row: String,
    val rows: List<UploadViewFileRow>
)

@Serializable
data class UploadViewKind(
    val key: String,
    val word: String
)

@Serializable
data class UploadViewProgress(
    val done: Long,
    val total: Long,
    val line: String,
    val zip: String? = null
)

@Serializable
data class UploadViewReviewed(
    val file: String,
    val ref: String,
    val lab: Boolean
)

@Serializable
data class UploadViewSave(
    val label: String,
    val enabled: Boolean,
    val why: String? = null,
    val error: String? = null
)

@Serializable(with = UploadViewSectionSerializer::class)
sealed interface UploadViewSection {

    @Serializable
    @SerialName("undated")
    data class Undated(
        val fileId: String,
        val title: String,
        val label: String,
        val name: String,
        val choose: String? = null,
        val chosen: String? = null
    ) : UploadViewSection

    @Serializable
    @SerialName("unsure")
    data class Unsure(
        val title: String,
        val footer: String,
        val rows: List<UploadViewValueRow>
    ) : UploadViewSection

    @Serializable
    @SerialName("failed")
    data class Failed(
        val title: String,
        val rows: List<UploadViewFileLine>,
        val retry: String? = null
    ) : UploadViewSection

    @Serializable
    @SerialName("notSaved")
    data class NotSaved(
        val title: String,
        val lines: List<String>,
        val footer: String
    ) : UploadViewSection

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : UploadViewSection
}

/** UploadViewSection read by its "kind": a tag this build does not list reads as Unknown. */
object UploadViewSectionSerializer : JsonContentPolymorphicSerializer<UploadViewSection>(UploadViewSection::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<UploadViewSection> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "undated" -> UploadViewSection.Undated.serializer()
            "unsure" -> UploadViewSection.Unsure.serializer()
            "failed" -> UploadViewSection.Failed.serializer()
            "notSaved" -> UploadViewSection.NotSaved.serializer()
            else -> UploadViewSection.Unknown.serializer()
        }
}

@Serializable
data class UploadViewStop(
    val label: String
)

@Serializable
data class UploadViewSure(
    val line: String,
    val showAll: String,
    val rows: List<UploadViewValueRow>,
    val hide: String? = null
)

@Serializable
data class UploadViewValueRow(
    val fileId: String,
    val ref: String,
    val label: String,
    val value: String? = null,
    val unit: String? = null,
    val question: String? = null,
    val unitNote: String? = null,
    val day: String? = null,
    val dayLine: String? = null,
    val held: String? = null,
    val conflict: String? = null,
    val ticked: Boolean,
    val error: String? = null,
    val replace: String? = null,
    val replaceLabel: String? = null,
    val replaces: String? = null,
    val replacing: Boolean? = null,
    val copy: String? = null
)
