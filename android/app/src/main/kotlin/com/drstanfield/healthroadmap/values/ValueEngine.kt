package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.bridge.MyData
import com.drstanfield.healthroadmap.bridge.OtherUnitOffer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.id
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/** What the engine says of a typed value. */
class ValueEngine(private val engine: EngineClient) {

    /** What Add blood test lists. The ask is `contract-lab-search.ts`'s. */
    suspend fun search(text: String, data: MyData): BloodTestSearch? = engine.bloodTestSearch(
        buildJsonObject {
            put("search", text)
            put("offersPsa", data.planRows?.offersPsa == true)
            putJsonArray("held") {
                for (row in data.bloodTests + data.psa + data.labTests.orEmpty()) addJsonObject {
                    put("id", row.id)
                    put("key", row.metric)
                    put("core", row.series == null)
                    put("label", row.label)
                    put("unit", row.unit)
                }
            }
        }.toString(),
    )

    /** Null when the engine cannot say. While `editing`, a number that more digits could bring inside the limits is let be. */
    suspend fun judge(sheet: ValueSheet, editing: Boolean): Verdict? = withContext(Dispatchers.Default) {
        val pressure = sheet.shown.row.isPressure
        engine.typedEntry(if (pressure) pressure(sheet, editing) else ask(sheet, editing))?.run {
            val advance = if (pressure && editing && sheet.at == Place.TOP_TYPED) engine.advance(sheet.text, sheet.bottom) else null
            Verdict(message, canSave, editJson, if (message == null) null else offer(sheet), advance)
        }
    }

    /** `contract-typed.ts` refuses a key it does not know. */
    private fun ask(sheet: ValueSheet, editing: Boolean): String = buildJsonObject {
        val shown = sheet.shown
        val lab = shown.row.series != null
        context(sheet)
        put("text", sheet.text)
        put("editing", editing)
        if (shown.named != null) {
            put("kind", "labAddName")
            put("name", shown.row.label)
            put("labUnit", shown.unit)
            return@buildJsonObject
        }
        put("kind", if (shown.correcting != null) "correct" else if (lab) "labAdd" else "add")
        shown.correcting?.let { put("id", it.id) }
        put(if (lab && shown.correcting == null) "series" else "metric", shown.row.metric)
        if (lab) put("labUnit", shown.unit)
    }.toString()

    /** An untouched half goes as it is stored, so a decimal the page rounds is not lost. */
    private fun pressure(sheet: ValueSheet, editing: Boolean): String = buildJsonObject {
        context(sheet)
        put("kind", "bloodPressure")
        put("systolic", sheet.text)
        put("diastolic", sheet.bottom)
        put("editing", if (!editing) null else if (sheet.at == Place.BOTTOM) "diastolic" else "systolic")
        sheet.shown.correcting?.let { old ->
            putJsonObject("replace") {
                put("pairIds", Json.encodeToJsonElement(old.pairIds.orEmpty()))
                putJsonObject("original") {
                    put("systolic", old.systolic)
                    put("diastolic", old.diastolic)
                    put("systolicValue", old.systolicValue)
                    put("diastolicValue", old.diastolicValue)
                }
            }
        }
    }.toString()

    /** A correction stays on its own day. */
    private fun JsonObjectBuilder.context(sheet: ValueSheet) = sheet.shown.run {
        put("units", seen.units)
        put("lpaUnit", seen.lpaUnit)
        put("epoch", seen.epoch)
        put("choices", Json.encodeToJsonElement(seen.choices))
        put("day", correcting?.day ?: sheet.day.toString())
    }

    private suspend fun offer(sheet: ValueSheet): OtherUnitOffer? = sheet.shown.run {
        if (row.switchable == true) engine.otherUnit(row.metric, sheet.text, seen.unitsOf(row)) else null
    }
}
