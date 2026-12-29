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
@JvmInline
value class BpAdvance(val value: String) {
    companion object {
        val ADVANCE = BpAdvance("advance")
        val DEFER = BpAdvance("defer")
        val STAY = BpAdvance("stay")
        val KNOWN: List<BpAdvance> = listOf(ADVANCE, DEFER, STAY)
    }
}

@Serializable
data class ClinicalRulesVersion(
    val version: Long
)

@Serializable
@JvmInline
value class EraseHeldAnswer(val value: String) {
    companion object {
        val NOT_HELD = EraseHeldAnswer("none")
        val TRANSIENT = EraseHeldAnswer("transient")
        val DEFINITE = EraseHeldAnswer("definite")
        val DELIVERY_UNKNOWN = EraseHeldAnswer("unknown")
        val EXPIRED = EraseHeldAnswer("expired")
        val KNOWN: List<EraseHeldAnswer> = listOf(NOT_HELD, TRANSIENT, DEFINITE, DELIVERY_UNKNOWN, EXPIRED)
    }
}

@Serializable
data class FigureInkValues(
    val light: String,
    val dark: String,
    val strongLight: String,
    val strongDark: String
)

@Serializable
data class LabSearchMatch(
    val name: String,
    val key: String,
    val kind: String,
    val units: List<String>
)

@Serializable
data class LibraryFigureArt(
    val scene: JsonElement,
    val palette: Map<String, FigureInkValues>,
    val contrastWeight: Double,
    val minimumStroke: Double,
    val miterLimit: Double? = null,
    val figureLabel: String? = null,
    val replayLabel: String? = null,
    val pauseLabel: String? = null
)

@Serializable
data class MedicationImportCounts(
    val medicines: Long,
    val added: Long,
    val withdrawn: Long,
    val alreadyInRecord: Long,
    val notRead: Long
)

@Serializable
data class MedicationImportResult(
    val ok: Boolean,
    val record: String,
    val erase: String? = null,
    val outcome: MedicationImportCounts
)

@Serializable
data class MedicationProblem(
    val code: MedicationProblemCode,
    val index: Long? = null
)

@Serializable
enum class MedicationProblemCode {
    @SerialName("dose") DOSE,
    @SerialName("form") FORM,
    @SerialName("duplicate") DUPLICATE,
    @SerialName("empty") EMPTY,
    @SerialName("invalid") INVALID
}

@Serializable
data class MedicationReviewCounts(
    val confirmed: Long
)

@Serializable
data class MedicationReviewResult(
    val ok: Boolean,
    val record: String,
    val erase: String? = null,
    val problem: MedicationProblem? = null,
    val outcome: MedicationReviewCounts
)

@Serializable
data class OnboardingPlanAnswer(
    val supplied: List<OnboardingPlanPage>,
    val first: OnboardingPlanPage,
    val steps: List<OnboardingPlanStep>
)

@Serializable
enum class OnboardingPlanPage {
    @SerialName("health") HEALTH,
    @SerialName("sex") SEX,
    @SerialName("birth") BIRTH,
    @SerialName("height") HEIGHT,
    @SerialName("weight") WEIGHT,
    @SerialName("review") REVIEW
}

@Serializable
data class OnboardingPlanStep(
    val step: OnboardingPlanPage,
    val next: OnboardingPlanPage?,
    val previous: OnboardingPlanPage?
)

@Serializable(with = UploadEffectSerializer::class)
sealed interface UploadEffect {

    @Serializable
    @SerialName("list")
    data class List(
        val run: Long,
        val id: String
    ) : UploadEffect

    @Serializable
    @SerialName("hash")
    data class Hash(
        val run: Long,
        val id: String
    ) : UploadEffect

    @Serializable
    @SerialName("convert")
    data class Convert(
        val run: Long,
        val id: String
    ) : UploadEffect

    @Serializable
    @SerialName("send")
    data class Send(
        val run: Long,
        val id: String,
        val attempt: Long,
        val flags: UploadFlags
    ) : UploadEffect

    @Serializable
    @SerialName("abort")
    data class Abort(
        val ids: kotlin.collections.List<String>
    ) : UploadEffect

    @Serializable
    @SerialName("forget")
    data class Forget(
        val ids: kotlin.collections.List<String>
    ) : UploadEffect

    @Serializable
    @SerialName("save")
    data class Save(
        val run: Long,
        val attempt: Long
    ) : UploadEffect

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val type: String) : UploadEffect
}

/** UploadEffect read and written by its "type": a tag this build does not list reads as Unknown. */
object UploadEffectSerializer : KSerializer<UploadEffect> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("UploadEffect")
    override fun deserialize(decoder: Decoder): UploadEffect {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        val strategy = when (element.jsonObject["type"]?.jsonPrimitive?.contentOrNull) {
            "list" -> UploadEffect.List.serializer()
            "hash" -> UploadEffect.Hash.serializer()
            "convert" -> UploadEffect.Convert.serializer()
            "send" -> UploadEffect.Send.serializer()
            "abort" -> UploadEffect.Abort.serializer()
            "forget" -> UploadEffect.Forget.serializer()
            "save" -> UploadEffect.Save.serializer()
            else -> UploadEffect.Unknown.serializer()
        }
        return input.json.decodeFromJsonElement(strategy, element)
    }
    override fun serialize(encoder: Encoder, value: UploadEffect) {
        val output = encoder as JsonEncoder
        val (tag, body) = when (value) {
            is UploadEffect.List -> "list" to output.json.encodeToJsonElement(UploadEffect.List.serializer(), value)
            is UploadEffect.Hash -> "hash" to output.json.encodeToJsonElement(UploadEffect.Hash.serializer(), value)
            is UploadEffect.Convert -> "convert" to output.json.encodeToJsonElement(UploadEffect.Convert.serializer(), value)
            is UploadEffect.Send -> "send" to output.json.encodeToJsonElement(UploadEffect.Send.serializer(), value)
            is UploadEffect.Abort -> "abort" to output.json.encodeToJsonElement(UploadEffect.Abort.serializer(), value)
            is UploadEffect.Forget -> "forget" to output.json.encodeToJsonElement(UploadEffect.Forget.serializer(), value)
            is UploadEffect.Save -> "save" to output.json.encodeToJsonElement(UploadEffect.Save.serializer(), value)
            is UploadEffect.Unknown -> value.type to output.json.encodeToJsonElement(UploadEffect.Unknown.serializer(), value)
        }
        output.encodeJsonElement(JsonObject(mapOf("type" to JsonPrimitive(tag)) + body.jsonObject))
    }
}

@Serializable
data class UploadEffects(
    val effects: List<UploadEffect>
)

@Serializable
data class UploadFlags(
    val ownDates: Boolean,
    val undatedPrev: Boolean,
    val refusedRows: Boolean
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
    val unconfirmed: Long? = null,
    val skippedValues: Long? = null,
    val skippedLabValues: Long? = null,
    val labScreenings: Long? = null,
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
    val reviewed: List<UploadViewReviewed>? = null,
    val fits: List<UploadViewFit>? = null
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

/** UploadViewSection read and written by its "kind": a tag this build does not list reads as Unknown. */
object UploadViewSectionSerializer : KSerializer<UploadViewSection> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("UploadViewSection")
    override fun deserialize(decoder: Decoder): UploadViewSection {
        val input = decoder as JsonDecoder
        val element = input.decodeJsonElement()
        val strategy = when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "undated" -> UploadViewSection.Undated.serializer()
            "unsure" -> UploadViewSection.Unsure.serializer()
            "failed" -> UploadViewSection.Failed.serializer()
            "notSaved" -> UploadViewSection.NotSaved.serializer()
            else -> UploadViewSection.Unknown.serializer()
        }
        return input.json.decodeFromJsonElement(strategy, element)
    }
    override fun serialize(encoder: Encoder, value: UploadViewSection) {
        val output = encoder as JsonEncoder
        val (tag, body) = when (value) {
            is UploadViewSection.Undated -> "undated" to output.json.encodeToJsonElement(UploadViewSection.Undated.serializer(), value)
            is UploadViewSection.Unsure -> "unsure" to output.json.encodeToJsonElement(UploadViewSection.Unsure.serializer(), value)
            is UploadViewSection.Failed -> "failed" to output.json.encodeToJsonElement(UploadViewSection.Failed.serializer(), value)
            is UploadViewSection.NotSaved -> "notSaved" to output.json.encodeToJsonElement(UploadViewSection.NotSaved.serializer(), value)
            is UploadViewSection.Unknown -> value.kind to output.json.encodeToJsonElement(UploadViewSection.Unknown.serializer(), value)
        }
        output.encodeJsonElement(JsonObject(mapOf("kind" to JsonPrimitive(tag)) + body.jsonObject))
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
