// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.
// contractHash: 8ab021a20875374a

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
