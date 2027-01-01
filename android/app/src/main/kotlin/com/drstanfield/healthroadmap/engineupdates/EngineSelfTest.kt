package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.EditOutcome
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.DoorAnswer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.PhoneFiles
import com.drstanfield.healthroadmap.engine.read
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.health.healthOf
import java.time.Instant
import java.util.Locale
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

internal class MemoryPhone : PhoneFiles {
    private var record: String? = null
    override fun read() = record
    override fun write(text: String): Nothing? {
        record = text
        return null
    }
    override fun remove() { record = null }
    override fun pending(op: String) = 0
    override fun pendingErase(write: String?, expected: String?) = ""
}

private fun String.obj() = Json.parseToJsonElement(this).jsonObject
private fun JsonObject.field(key: String) = getValue(key).jsonPrimitive
private fun JsonObject.rows() = getValue("measurements").jsonArray.map { it.jsonObject }

internal suspend fun EngineHost.selfTest(sample: String) {
    val id = UUID.randomUUID().toString()
    val client = EngineClient(this, id)
    val launch = """{"ask":"connection","event":{"type":"launched","provider":null,"firstConnect":false}}"""
    val connection = client.cloudStep(launch) as CloudStep.Connection
    val status = buildJsonObject {
        put("ask", "status")
        put("state", connection.state)
        put("pending", false)
    }
    check(client.cloudStep(status.toString()) is CloudStep.Status)
    val fixture = sample.obj()
    val time = fixture.getValue("meta").jsonObject.field("updatedAt").content
    val now = Instant.parse(time)
    val empty = checkNotNull(client.newRecord(now, Locale.US, "UTC"))
    val profile = fixture.getValue("profile").jsonObject
    val edit = EngineEdit.Profile(profile.field("sex").content, profile.field("birthYear").double,
        profile.field("birthMonth").double, profile.field("heightCm").double)

    suspend fun apply(record: String, change: EngineEdit): String {
        val args = listOf(record, Json.encodeToString(EngineEdit.serializer(), change), time, id, "{}")
        return checkNotNull(call(EngineDoor.APPLY_EDIT_JSON, args).read(EditOutcome.serializer()).valueOrNull()?.record)
    }

    val made = apply(empty, edit)
    val screen = checkNotNull(client.screen(made, now).valueOrNull())
    check(healthOf(screen) != null && screen.plan.sections != null && screen.plan.tiles != null)
    val plan = call(EngineDoor.PLAN_JSON, listOf(made, time, id, "{}")).valueOrNull() as DoorAnswer.Text
    plan.text.obj()

    val weights = fixture.rows().filter { it.field("metricType").content == "weight" }.sortedBy { it.field("recordedAt").content }
    val first = weights.first().field("id")
    val corrected = apply(sample, EngineEdit.Correct(first.content, weights.last().field("value").double))
    val ids = (fixture.rows() + corrected.obj().rows()).map { it.field("id") }.toSet()
    check(ids.size == fixture.rows().size + 1)
    val meta = fixture.getValue("meta").jsonObject + mapOf("eraseEpoch" to JsonPrimitive(1), "erasedAt" to JsonPrimitive(time))
    val erased = JsonObject(fixture + ("meta" to JsonObject(meta))).toString()
    suspend fun merge(left: String, right: String): JsonObject {
        val result = call(EngineDoor.MERGE_JSON, listOf(left, right, time, id)).valueOrNull() as DoorAnswer.Text
        return result.text.obj()
    }
    for (rows in listOf(merge(sample, corrected), merge(corrected, sample)).map { it.rows() }) {
        check(rows.size == ids.size && rows.map { it.field("id") }.toSet() == ids)
        check(rows.single { it.field("id") == first }.field("status").content == "entered-in-error")
    }
    for (merged in listOf(merge(corrected, erased), merge(erased, corrected))) {
        check(merged.getValue("meta").jsonObject.field("eraseEpoch") == JsonPrimitive(1))
    }
}
