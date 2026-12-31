package com.drstanfield.healthroadmap.medicines

import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.DeletePages
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One stored medicine. */
internal data class Med(val key: String, val drug: String, val dose: Double? = null, val unit: String? = dose?.let { "mg" })

/** The sample's person with these medicines alone, and no history. */
internal fun recordTaking(vararg meds: Med): String {
    val rows = meds.map {
        JsonObject(mapOf(
            "id" to JsonPrimitive("id-${it.key}"), "medicationKey" to JsonPrimitive(it.key), "drugName" to JsonPrimitive(it.drug), "doseValue" to JsonPrimitive(it.dose), "doseUnit" to JsonPrimitive(it.unit),
            "updatedAt" to JsonPrimitive("2026-12-01T09:00:00.000Z"), "lamport" to JsonPrimitive(0),
        ))
    }
    return changed(changed(StoreStage.sample, "medications") { JsonArray(rows) }, "medicationHistory") { JsonArray(emptyList()) }
}

/** What a person does with their medicines, over the real engine, store and file. */
abstract class MedicinePages : DeletePages() {
    private fun rows(part: String) = Json.parseToJsonElement(files.record.readText()).jsonObject[part]?.jsonArray.orEmpty().map { it.jsonObject }
    private fun JsonObject.word(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    internal val stored: List<Med>
        get() = rows("medications").map { Med(it.word("medicationKey").orEmpty(), it.word("drugName").orEmpty(), it["doseValue"]?.jsonPrimitive?.doubleOrNull, it.word("doseUnit")) }

    internal fun stored(key: String): Med? = stored.singleOrNull { it.key == key }

    /** What the history says happened to one, oldest first. */
    internal fun history(key: String): List<String?> = rows("medicationHistory").filter { it.word("medicationKey") == key }.map { it.word("changeType") }

    internal val medicines: List<RecordMedicineRow> get() = runBlocking { store.opened() }.health.screen.myData.medicines.orEmpty()
    internal fun medicine(key: String) = medicines.single { it.key == key }

    internal fun taking(vararg meds: Med): ByteArray = recordTaking(*meds).encodeToByteArray()

    /** As another window of the app would. */
    internal fun elsewhere(edit: EngineEdit): SaveResult = runBlocking { store.save(edit, store.opened().seen) }.also { rests() }

    protected fun toList(what: SemanticsMatcher) {
        stage.waitUntil(20_000) { count(hasTestTag(HEALTH_LIST)) > 0 }
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(what)
    }

    /** The row on My health, with its answer. */
    internal fun line(row: RecordMedicineRow) = hasText(row.label) and hasText(row.summary ?: "Add") and hasClickAction()

    protected fun openSheet(key: String) {
        val row = line(medicine(key))
        toList(row)
        stage.onNode(row).performClick()
        rests()
        waitFor("Status")
    }

    protected fun choose(words: String) {
        stage.onNode(hasText(words) and hasClickAction()).performScrollTo().performClick()
        rests()
    }

    protected fun typeDose(text: String) {
        stage.onNode(hasContentDescription("Dose") and hasSetTextAction()).performTextReplacement(text)
        rests()
    }

    /** Save and Cancel stand above what scrolls. */
    protected fun tapBar(words: String) {
        stage.onNode(hasText(words) and hasClickAction()).performClick()
        rests()
    }

    internal val sheet: MedicineSheet get() = (held.medicines.state as Medicines.Open).sheet
    internal val closed: Boolean get() = held.medicines.state == Medicines.Idle

    /** Waits until nothing is judged or saved, and My health shows the record as it is. */
    protected fun rests() {
        waitUntil("the sheet rests") { (held.medicines.state as? Medicines.Open)?.let { it.sheet.turn.entry is Entry.Judged } ?: true }
        val now = runBlocking { store.opened().health }
        waitUntil("the list shows the record as it is") { (held.record.state.value as HealthState.Shown).health === now }
        stage.waitForIdle()
    }

    /** Behind the screen's back, as a late tap would. */
    internal fun send(event: MedicinesEvent) = onMain { held.medicines.send(event) }
}
