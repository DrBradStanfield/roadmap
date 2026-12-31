package com.drstanfield.healthroadmap.health

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The record with a mistake, a waist out of range, a value printed as a limit, a row of no known metric, and a stopped supplement. */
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
    val stopped = JsonObject(
        mapOf(
            "id" to "stopped", "supplementKey" to "omega3", "supplementName" to "Omega-3", "doseUnit" to "mg",
            "status" to "stopped", "startedAt" to "2026-12-01T09:00:00.000Z", "updatedAt" to "2026-12-01T09:00:00.000Z",
        ).mapValues { JsonPrimitive(it.value) } + mapOf("doseValue" to JsonPrimitive(1000), "lamport" to JsonPrimitive(0)),
    )
    return JsonObject(file + measurements + labs + rows("supplements", stopped) + rows("supplementHistory", JsonObject(stopped + ("changeType" to JsonPrimitive("stopped"))))).toString()
}

private fun row(id: String, day: String, value: Int, vararg more: Pair<String, String>): JsonObject {
    val words = mapOf("id" to id, "recordedAt" to day, "createdAt" to "${day}T09:00:00.000Z", "source" to "manual", "status" to "active") + more
    return JsonObject(words.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(value)))
}

internal class Measured(val metric: String, val day: String, val value: Int)

/** The record with more measurements, and without its own blood pressures when `dropPressure`. */
internal fun measured(record: String, vararg more: Measured, dropPressure: Boolean = false): String {
    val file = Json.parseToJsonElement(record).jsonObject
    val kept = file.getValue("measurements").jsonArray.filterNot { dropPressure && it.jsonObject.getValue("metricType").jsonPrimitive.content.endsWith("_bp") }
    val added = more.mapIndexed { index, it -> row("more$index", it.day, it.value, "metricType" to it.metric) }
    return JsonObject(file + ("measurements" to JsonArray(kept + added))).toString()
}

/** The first card of the sample's blood pressure with a badge, which no record of the sample's kind brings. */
internal fun badged(health: Health): Health {
    val at = health.lines.indexOfFirst { it.content is Content.Card }
    return Health(health.screen, health.lines.mapIndexed { index, line -> if (index == at) line.copy(badge = "Next step", category = "Blood Pressure") else line })
}

/** The record before anything is typed. */
internal fun empty(record: String): String {
    val kept = setOf("updatedAt", "lamport", "unitSystem")
    return JsonObject(
        Json.parseToJsonElement(record).jsonObject.mapValues { (name, value) ->
            when {
                value is JsonArray -> JsonArray(emptyList())
                name == "profile" || name == "screenings" -> JsonObject(value.jsonObject.filterKeys(kept::contains))
                else -> value
            }
        },
    ).toString()
}

/** One uploaded document, as the record keeps it. */
internal class Upload(val id: String, val title: String, val type: String, val day: String?, val words: String, val file: String? = null)

internal fun withDocuments(record: String, vararg documents: Upload): String {
    val rows = documents.map { it ->
        JsonObject(
            mapOf(
                "id" to it.id, "title" to it.title, "type" to it.type, "date" to it.day, "extractedText" to it.words, "sourceFileName" to it.file,
                "fileRef" to it.file?.let { name -> "documents/$name" }.orEmpty(), "contentHash" to "", "mimeType" to if (it.file == null) "" else "application/pdf", "addedAt" to "2026-10-01T09:00:00.000Z",
            ).mapValues { (_, value) -> JsonPrimitive(value) },
        )
    }
    return JsonObject(Json.parseToJsonElement(record).jsonObject + ("documents" to JsonArray(rows))).toString()
}
