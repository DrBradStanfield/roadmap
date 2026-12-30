package com.drstanfield.healthroadmap.health

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/** The record with a mistake, a waist out of range, a value printed as a limit, and a row of no known metric. */
internal fun odd(record: String): String {
    val file = Json.parseToJsonElement(record).jsonObject
    fun rows(list: String, vararg more: JsonObject): Pair<String, JsonElement> = list to JsonArray(file.getValue(list).jsonArray + more)
    val measurements = rows(
        "measurements",
        row("struck", "2026-11-20", 814, "metricType" to "weight", "status" to "entered-in-error"),
        row("far", "2026-12-01", 900, "metricType" to "waist"),
        row("unknown", "2026-12-01", 1, "metricType" to "synthetic_metric"),
    )
    val labs = rows("labValues", row("limit", "2026-11-01", 5, "metricName" to "ferritin", "unit" to "µg/L", "comparator" to "<"))
    return JsonObject(file + measurements + labs).toString()
}

private fun row(id: String, day: String, value: Int, vararg more: Pair<String, String>): JsonObject {
    val words = mapOf("id" to id, "recordedAt" to day, "createdAt" to "${day}T09:00:00.000Z", "source" to "manual", "status" to "active") + more
    return JsonObject(words.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(value)))
}
