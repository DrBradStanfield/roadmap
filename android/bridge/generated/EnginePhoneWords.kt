// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable
data class PhoneWords(
    val entry: PhoneWordsEntry? = null,
    val bloodTest: PhoneWordsBloodTest? = null,
    val welcome: PhoneWordsWelcome? = null,
    val tour: PhoneWordsTour? = null,
    val questions: PhoneWordsQuestions? = null,
    val history: PhoneWordsHistory? = null,
    val screening: PhoneWordsScreening? = null,
    val medicine: PhoneWordsMedicine? = null,
    val supplement: PhoneWordsSupplement? = null,
    val guides: PhoneWordsGuides? = null,
    val chat: PhoneWordsChat? = null
)

@Serializable
data class PhoneWordsBloodTest(
    val addTitle: String? = null,
    val search: String? = null,
    val addName: String? = null
)

@Serializable
data class PhoneWordsChat(
    val chat: String? = null,
    val history: String? = null,
    val menu: String? = null,
    val newChat: String? = null,
    val ask: String? = null,
    val send: String? = null,
    val stop: String? = null,
    val thinking: String? = null,
    val answering: String? = null,
    val sources: String? = null,
    val retry: String? = null,
    val latest: String? = null,
    val empty: String? = null,
    val done: String? = null,
    val close: String? = null
)

@Serializable
data class PhoneWordsEntry(
    val save: String? = null,
    val cancel: String? = null,
    val day: String? = null,
    val unit: String? = null,
    val printedUnit: String? = null,
    val now: String? = null,
    val correct: String? = null
)

@Serializable
data class PhoneWordsGuides(
    val step: String? = null,
    val showStep: String? = null,
    val paused: String? = null
)

@Serializable
data class PhoneWordsHistory(
    val previous: String? = null,
    val today: String? = null,
    val yesterday: String? = null,
    val latest: String? = null,
    val none: String? = null,
    val empty: String? = null,
    val all: String? = null,
    val allTitle: String? = null,
    val changes: String? = null
)

@Serializable
data class PhoneWordsMedicine(
    val status: String? = null,
    val medicine: String? = null,
    val dose: String? = null,
    val other: String? = null,
    val notSure: String? = null,
    val record: String? = null,
    val change: String? = null
)

@Serializable
data class PhoneWordsQuestions(
    val back: String? = null,
    val progress: String? = null,
    val month: String? = null,
    val year: String? = null,
    val units: String? = null
)

@Serializable
data class PhoneWordsScreening(
    val add: String? = null,
    val addTest: String? = null,
    val edit: String? = null,
    val editTest: String? = null,
    val past: String? = null,
    val latest: String? = null,
    val next: String? = null,
    val `when`: String? = null,
    val done: String? = null
)

@Serializable
data class PhoneWordsSupplement(
    val dose: String? = null,
    val addTitle: String? = null,
    val search: String? = null,
    val addName: String? = null,
    val featured: String? = null
)

@Serializable
data class PhoneWordsTour(
    val snapshot: String? = null,
    val foundation: String? = null,
    val bloodTests: String? = null,
    val next: String? = null,
    val done: String? = null,
    val skip: String? = null,
    val spoken: String? = null
)

@Serializable
data class PhoneWordsWelcome(
    val start: String? = null,
    val numbers: String? = null,
    val record: String? = null,
    val recorded: String? = null
)
