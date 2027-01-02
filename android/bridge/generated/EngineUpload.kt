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
data class UploadViewFit(
    val fileId: String,
    val title: String,
    val printed: String? = null,
    val line: String? = null,
    val ready: Boolean,
    val day: String? = null,
    val dayLabel: String? = null,
    val pickerLine: String? = null,
    val screening: UploadViewFitTick? = null
)

@Serializable
data class UploadViewFitOption(
    val value: String,
    val label: String
)

@Serializable
data class UploadViewFitResult(
    val label: String,
    val value: String,
    val hint: String? = null,
    val options: kotlin.collections.List<UploadViewFitOption>
)

@Serializable
data class UploadViewFitTick(
    val checked: Boolean,
    val disabled: Boolean,
    val result: UploadViewFitResult? = null
)
