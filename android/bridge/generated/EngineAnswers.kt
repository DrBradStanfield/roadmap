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
data class HistoryEgfr(
    val day: String,
    val source: String
)

@Serializable
data class HistoryMarker(
    val id: String,
    val day: String,
    val label: String
)

@Serializable
data class MetricHistory(
    val metric: String,
    val label: String,
    val unit: String,
    val rows: List<MetricHistoryRow>,
    val unitsNote: String? = null,
    val plan: HistoryEgfr? = null,
    val trend: List<Double>? = null,
    val excluded: Boolean,
    val markers: List<HistoryMarker>? = null
)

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
    val note: String? = null,
    val unit: String? = null,
    val number: Double? = null,
    val source: String? = null
)

@Serializable
data class PhoneReminders(
    val eraseEpoch: Long,
    val upcoming: List<ReminderItem>,
    val notifications: List<ReminderNotification>,
    val firstSeen: Map<String, String>? = null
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
