package com.drstanfield.healthroadmap.engine

import java.time.LocalDate
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/** The record with 3,000 more days of weight. */
internal fun longer(record: String): String {
    val file = Json.parseToJsonElement(record).jsonObject
    val rows = List(3_000) { at ->
        val day = LocalDate.parse("2026-10-20").minusDays(at.toLong()).toString()
        val words = mapOf(
            "id" to "w-$at", "metricType" to "weight", "recordedAt" to day, "createdAt" to "${day}T07:00:00.000Z",
            "source" to "manual", "status" to "active",
        )
        JsonObject(words.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(70 + at % 9)))
    }
    return JsonObject(file + ("measurements" to JsonArray(file.getValue("measurements").jsonArray + rows))).toString()
}
