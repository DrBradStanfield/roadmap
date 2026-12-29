// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.KSerializer
import kotlinx.serialization.KeepGeneratedSerializer
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable
data class ChatConversation(
    val id: String,
    val title: String,
    val createdAt: String,
    val updatedAt: String
)

@Serializable
data class ChatEditLine(
    val text: String,
    val replaces: String? = null
)

@Serializable
data class ChatEditMedications(
    val lines: List<ChatEditLine>,
    val undo: JsonElement? = null,
    val refusal: String? = null
)

@Serializable
data class ChatEditReview(
    val lines: List<ChatEditLine>,
    val refusal: String? = null,
    val seen: JsonElement? = null
)

@Serializable
data class ChatEditsPreview(
    val medications: ChatEditMedications? = null,
    val review: ChatEditReview? = null
)

@Serializable
data class ChatMessage(
    val id: String,
    val role: String,
    val content: String,
    val createdAt: String,
    val isFallback: Boolean? = null
)

@Serializable
data class ChatRecorded(
    val value: String,
    val saved: Boolean? = null
)

@Serializable
@JvmInline
value class CloudCloseAnswer(val value: String) {
    companion object {
        val NOT_OPEN = CloudCloseAnswer("none")
        val CLOSED = CloudCloseAnswer("closed")
        val COPIED = CloudCloseAnswer("copied")
        val UNREACHABLE = CloudCloseAnswer("unreachable")
        val KNOWN: List<CloudCloseAnswer> = listOf(NOT_OPEN, CLOSED, COPIED, UNREACHABLE)
    }
}

@Serializable(with = CloudEraseAnswerLenientSerializer::class)
@KeepGeneratedSerializer
data class CloudEraseAnswer(
    val success: Boolean,
    val error: String? = null,
    val erased: Boolean,
    val chatErased: Boolean? = null,
    val cloudChatErased: Boolean? = null,
    val cloudChatProblem: String? = null,
    val warning: String? = null,
    val view: CloudRecordView? = null,
    val reason: EraseReason? = null,
    val words: String? = null,
    val cancel: List<String>? = null,
    val refused: Boolean? = null
)

internal object CloudEraseAnswerLenientSerializer : KSerializer<CloudEraseAnswer> {
    private val generated = CloudEraseAnswer.generatedSerializer()
    override val descriptor: SerialDescriptor = generated.descriptor
    override fun serialize(encoder: Encoder, value: CloudEraseAnswer) = generated.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): CloudEraseAnswer = decodeLenient(decoder, generated, lenient = setOf("error", "chatErased", "cloudChatErased", "cloudChatProblem", "warning", "view", "reason", "words", "cancel"), falseFlags = setOf("chatErased", "cloudChatErased"))
}

@Serializable
@JvmInline
value class CloudFlushAnswer(val value: String) {
    companion object {
        val SAVED = CloudFlushAnswer("saved")
        val FAILED = CloudFlushAnswer("failed")
        val KNOWN: List<CloudFlushAnswer> = listOf(SAVED, FAILED)
    }
}

@Serializable
data class CloudRecordView(
    val record: String,
    val erase: String,
    val session: Long,
    val eraseEpoch: Long? = null
)

@Serializable
@JvmInline
value class CloudRefreshAnswer(val value: String) {
    companion object {
        val CHANGED = CloudRefreshAnswer("changed")
        val SAME = CloudRefreshAnswer("same")
        val KNOWN: List<CloudRefreshAnswer> = listOf(CHANGED, SAME)
    }
}

@Serializable
data class DocumentSaveAnswer(
    val ok: Boolean,
    val record: String,
    val erase: String? = null,
    val saved: Long,
    val unstored: Long,
    val stored: Boolean?,
    val stale: Boolean
)

@Serializable
@JvmInline
value class EraseReason(val value: String) {
    companion object {
        val UNREACHABLE = EraseReason("unreachable")
        val NOT_SAVED = EraseReason("not-saved")
        val FAILED = EraseReason("failed")
        val KNOWN: List<EraseReason> = listOf(UNREACHABLE, NOT_SAVED, FAILED)
    }
}

@Serializable(with = FailedEventLenientSerializer::class)
@KeepGeneratedSerializer
data class FailedEvent(
    val kind: SyncFailureKind? = null,
    val eraseEpoch: Long? = null,
    val phase: String? = null,
    val eraseHeldWords: String? = null
)

internal object FailedEventLenientSerializer : KSerializer<FailedEvent> {
    private val generated = FailedEvent.generatedSerializer()
    override val descriptor: SerialDescriptor = generated.descriptor
    override fun serialize(encoder: Encoder, value: FailedEvent) = generated.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): FailedEvent = decodeLenient(decoder, generated, lenient = setOf("kind", "eraseEpoch", "phase", "eraseHeldWords"), epoch = "eraseEpoch")
}

@Serializable
data class HealthWrite(
    val syncId: String,
    val version: Long,
    val day: String,
    val values: Map<String, Double>
)

@Serializable
data class HistoryMarker(
    val id: String,
    val day: String,
    val label: String
)

@Serializable
data class LibraryGroup(
    val title: String,
    val pages: List<LibrarySummary>
)

@Serializable
data class LibraryIndex(
    val groups: List<LibraryGroup>
)

@Serializable
data class LibraryLink(
    val id: String,
    val title: String,
    val label: String? = null
)

@Serializable
data class LibraryPage(
    val id: String,
    val title: String,
    val summary: String,
    val group: String,
    val sections: List<LibrarySection>,
    val sources: List<LibrarySource>
)

@Serializable
data class LibrarySummary(
    val id: String,
    val title: String,
    val summary: String
)

@Serializable(with = MetricHistoryLenientSerializer::class)
@KeepGeneratedSerializer
data class MetricHistory(
    val metric: String,
    val label: String,
    val unit: String,
    val rows: List<MetricHistoryRow>,
    val unitsNote: String? = null,
    val trend: List<Double>? = null,
    val excluded: Boolean,
    val markers: List<HistoryMarker>? = null,
    val singleReadingLine: String? = null
)

internal object MetricHistoryLenientSerializer : KSerializer<MetricHistory> {
    private val generated = MetricHistory.generatedSerializer()
    override val descriptor: SerialDescriptor = generated.descriptor
    override fun serialize(encoder: Encoder, value: MetricHistory) = generated.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): MetricHistory = decodeLenient(decoder, generated, lenient = setOf("markers", "singleReadingLine"), markers = "markers")
}

@Serializable
data class MetricHistoryRow(
    val id: String,
    val value: String,
    val day: String,
    val status: String,
    val current: Boolean,
    val correction: Boolean,
    val systolic: String? = null,
    val diastolic: String? = null,
    val systolicLimit: String? = null,
    val diastolicLimit: String? = null,
    val systolicValue: Double? = null,
    val diastolicValue: Double? = null,
    val pairIds: List<String>? = null,
    val bound: Double? = null,
    val unit: String? = null,
    val number: Double? = null
)

@Serializable
data class PhoneEraseAnswer(
    val record: String,
    val chatHistory: String? = null
)

@Serializable
data class PhoneReminders(
    val eraseEpoch: Long,
    val upcoming: List<ReminderItem>,
    val notifications: List<ReminderNotification>,
    val firstSeen: Map<String, String>? = null
)

@Serializable
data class ReminderHeader(
    val schemaVersion: Long,
    val eraseEpoch: Long
)

@Serializable
data class ReminderItem(
    val category: String,
    val group: String,
    val label: String,
    val dueAt: String,
    val overdue: Boolean,
    val dueText: String
)

@Serializable
data class ReminderNotification(
    val id: String,
    val fireDay: String,
    val categories: List<String>,
    val hour: Long? = null
)

@Serializable
data class ReminderRefusal(
    val reminderHeader: ReminderHeader? = null
)

@Serializable
@JvmInline
value class SyncedEvent(val value: String) {
    companion object {
        val NO_READ = SyncedEvent("")
        val READ = SyncedEvent("read")
        val KNOWN: List<SyncedEvent> = listOf(NO_READ, READ)
    }
}

@Serializable
@JvmInline
value class SyncFailureKind(val value: String) {
    companion object {
        val SIGN_IN = SyncFailureKind("sign-in")
        val TOO_NEW = SyncFailureKind("too-new")
        val STORAGE_FULL = SyncFailureKind("storage-full")
        val UNREACHABLE = SyncFailureKind("unreachable")
        val KNOWN: List<SyncFailureKind> = listOf(SIGN_IN, TOO_NEW, STORAGE_FULL, UNREACHABLE)
    }
}

// Each reader takes a success envelope: its caller checks ok first.
private val answers = Json { ignoreUnknownKeys = true }

fun readChatDeleteJson(success: JsonObject): String =
    answers.decodeFromJsonElement(success.getValue("value"))

fun readChatListJson(success: JsonObject): List<ChatConversation> =
    answers.decodeFromJsonElement(success.getValue("value"))

fun readChatMessagesJson(success: JsonObject): List<ChatMessage> =
    answers.decodeFromJsonElement(success.getValue("value"))

fun readChatRecordExchangeJson(success: JsonObject): ChatRecorded =
    answers.decodeFromJsonElement(success)

fun readErasePhoneJson(success: JsonObject): PhoneEraseAnswer =
    answers.decodeFromJsonElement(success.getValue("value"))

fun readFailedEvent(text: String): FailedEvent? {
    val fields = runCatching { answers.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return null
    return FailedEvent(
        kind = (fields["kind"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let(::SyncFailureKind),
        eraseEpoch = runCatching { (fields["eraseEpoch"] as? JsonPrimitive)?.takeUnless { it.isString }?.content?.toBigDecimalOrNull()?.longValueExact() }.getOrNull(),
        phase = (fields["phase"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
        eraseHeldWords = (fields["eraseHeldWords"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
    )
}

fun readSyncedEvent(text: String): SyncedEvent = SyncedEvent(text)
