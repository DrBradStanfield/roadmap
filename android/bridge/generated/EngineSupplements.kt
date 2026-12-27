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
data class SupplementDoseSave(
    val dose: Double?
)

@Serializable
data class SupplementSearch(
    val state: String,
    val options: List<SupplementSearchOption>
)

@Serializable
data class SupplementSearchOption(
    val kind: String,
    val key: String?,
    val name: String
)
