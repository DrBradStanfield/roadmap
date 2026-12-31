package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.OtherUnitOffer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.entry.Verdict
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

/** What the engine says of a typed value. */
class ValueEngine(private val engine: EngineClient) {

    /** Null when the engine cannot say. While `editing`, a number that more digits could bring inside the limits is let be. */
    suspend fun judge(sheet: ValueSheet, editing: Boolean): Verdict? = withContext(Dispatchers.Default) {
        engine.typedEntry(ask(sheet, editing))?.run { Verdict(message, canSave, editJson, if (message == null) null else offer(sheet)) }
    }

    /** `contract-typed.ts` refuses a key it does not know. */
    private fun ask(sheet: ValueSheet, editing: Boolean): String = buildJsonObject {
        val shown = sheet.shown
        val lab = shown.row.series != null
        put("units", shown.seen.units)
        put("lpaUnit", shown.seen.lpaUnit)
        put("epoch", shown.seen.epoch)
        put("choices", Json.encodeToJsonElement(shown.seen.choices))
        put("day", sheet.day.toString())
        put("text", sheet.text)
        put("editing", editing)
        put("kind", if (shown.correcting != null) "correct" else if (lab) "labAdd" else "add")
        shown.correcting?.let { put("id", it.id) }
        put(if (lab && shown.correcting == null) "series" else "metric", shown.row.metric)
        if (lab) put("labUnit", shown.unit)
    }.toString()

    private suspend fun offer(sheet: ValueSheet): OtherUnitOffer? = sheet.shown.run {
        if (row.switchable == true) engine.otherUnit(row.metric, sheet.text, seen.unitsOf(row)) else null
    }
}
