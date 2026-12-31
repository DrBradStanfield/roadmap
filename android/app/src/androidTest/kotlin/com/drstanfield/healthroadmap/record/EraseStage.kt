package com.drstanfield.healthroadmap.record

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

/** Every list of a record that holds something of the person's. The screenings are an object. */
private val lists = listOf("measurements", "labValues", "medications", "medicationHistory", "supplements", "supplementHistory", "documents")

/** A record on the file, as an erase leaves or finds it. */
internal class OnFile(text: String) {
    private val record: JsonObject = Json.parseToJsonElement(text).jsonObject
    private val meta = record.getValue("meta").jsonObject
    val epoch: Long = meta["eraseEpoch"]?.jsonPrimitive?.long ?: 0
    val ids: Set<String> = lists.flatMap { record[it]?.jsonArray.orEmpty() }.mapNotNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull }.toSet()
    val erasedIds: Set<String> = record["erasedRows"]?.jsonObject?.get("ids")?.jsonArray.orEmpty().map { it.jsonPrimitive.content }.toSet()
    val erasedAt: String? = meta["erasedAt"]?.jsonPrimitive?.contentOrNull
    val details: Set<String> = record.getValue("profile").jsonObject.keys intersect setOf("sex", "birthYear", "birthMonth", "height", "heightCm")
    private val rows = lists.sumOf { record[it]?.jsonArray.orEmpty().size } + (record.getValue("screenings").jsonObject.keys - setOf("updatedAt", "lamport")).size
    val isEmpty: Boolean get() = rows == 0 && details.isEmpty()
}

internal suspend fun Eraser.rests(): Erase = withTimeout(60_000) { state.first { it != Erase.Erasing } }

/** Asks for an erase, and answers what it came to. */
internal suspend fun RecordStore.erases(): Erase {
    eraser.send(EraseEvent.Asked)
    return eraser.rests()
}

/** The person says yes to removing the file the app cannot read. */
internal suspend fun RecordStore.removesDamaged(): Erase {
    eraser.send(EraseEvent.Confirmed)
    return eraser.rests()
}

internal fun RecordStore.seenIt() = eraser.send(EraseEvent.Closed)
