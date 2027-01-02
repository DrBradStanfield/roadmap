// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)
@file:UseSerializers(StrictLongSerializer::class, StrictDoubleSerializer::class, StrictBooleanSerializer::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.UseSerializers
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable
data class InboxAnswer(
    val view: InboxView?,
    val busy: Boolean,
    val review: InboxReview? = null
)

@Serializable
data class InboxConsent(
    val title: String,
    val paragraphs: kotlin.collections.List<String>,
    val accept: String,
    val cancel: String
)

@Serializable
data class InboxLine(
    val text: String,
    val label: String? = null,
    val command: String? = null
)

@Serializable
data class InboxReview(
    val state: String,
    val decline: String
)

@Serializable
data class InboxSettings(
    val label: String,
    val checked: Boolean
)

@Serializable
data class InboxView(
    val settings: InboxSettings,
    val message: String?,
    val ask: Boolean,
    val picker: String?,
    val consent: InboxConsent?,
    val line: InboxLine?
)
