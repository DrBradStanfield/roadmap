package com.drstanfield.healthroadmap.medicines

import com.drstanfield.healthroadmap.bridge.MedicineSheetAnswer
import com.drstanfield.healthroadmap.bridge.MedicineSheetSave
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.testText
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.StoreStage
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5, US-77 AC19, US-79 AC29a and AC35. The tables health-core writes and the iPhone replays, over the engine's own rows. */
class MedicineTableTest {
    @Serializable
    private class Table(val cases: List<Case>, val openings: List<Opening>, val medicineChanges: List<Change>, val heldDoses: List<HeldDose>)

    @Serializable
    private class Layout(val medicine: Boolean, val dose: Boolean)

    @Serializable
    private class Case(val name: String, val key: String, val held: MedicineDraft, val layout: Layout, val answer: MedicineSheetAnswer? = null)

    @Serializable
    private class Saved(val status: String? = null, val drug: String? = null, val dose: Double? = null, val doseUnit: String? = null)

    @Serializable
    private class Opening(val name: String, val key: String, val record: Saved, val held: MedicineDraft)

    @Serializable
    private class Change(val name: String, val key: String, val held: MedicineDraft, val drug: String, val next: MedicineDraft)

    @Serializable
    private class HeldDose(val key: String, val drug: String, val dose: Double, val doseUnit: String? = null, val held: MedicineDraft, val change: String? = null, val next: MedicineDraft)

    @Serializable
    private class Saves(val cases: List<Save>)

    @Serializable
    private class Save(val name: String, val key: String, val record: Saved, val opens: MedicineDraft? = null, val held: MedicineDraft, val kind: String, val answer: MedicineSheetAnswer? = null)

    private val json = Json {
        ignoreUnknownKeys = true
        classDiscriminator = "kind"
    }
    private val table = json.decodeFromString<Table>(testText("medicine-sheet-cases.json"))
    private val client = EngineClient(StoreStage.engine, "test")
    private val engine = MedicineEngine(client)
    private val rows = runBlocking { checkNotNull(client.screen(recordTaking(Med("metformin", "xr_1000")), Instant.now()).valueOrNull()) }.myData.medicines.orEmpty().associateBy { it.key }
    private fun row(key: String, saved: Saved = Saved()) = rows.getValue(key).copy(status = saved.status, summary = null, drug = saved.drug, dose = saved.dose, doseUnit = saved.doseUnit)
    private fun sheet(row: RecordMedicineRow, draft: MedicineDraft) = MedicineSheet(OpenMedicine(row, Seen("", 0, "si", "", emptyMap())), draft)

    /** A draft prints no health value, so each is compared as the engine is sent it. */
    private fun same(name: String, expected: MedicineDraft?, now: MedicineDraft) = assertEquals(name, json.encodeToString(expected), json.encodeToString<MedicineDraft?>(now))

    @Test
    fun theSheetAsksForWhatHealthCoreSays() {
        assertTrue(table.cases.size >= 41)
        for (case in table.cases) sheet(row(case.key), case.held).run {
            assertEquals(case.name, case.layout.run { listOf(medicine, dose) }, listOf(asksMedicine, asksDose))
            assertEquals("Save: ${case.name}", case.answer != null, runBlocking { checkNotNull(engine.judge(this@run)) }.canSave)
        }
    }

    @Test
    fun itOpensOnWhatIsSavedAndClearsADoseAsHealthCoreSays() {
        assertTrue(table.openings.size >= 11 && table.medicineChanges.size >= 7 && table.heldDoses.size >= 6)
        for (opening in table.openings) same(opening.name, opening.held, row(opening.key, opening.record).start())
        for (change in table.medicineChanges) same(change.name, change.next, row(change.key).pick(change.held, change.drug))
        for (case in table.heldDoses) row(case.key, Saved("taking", case.drug, case.dose, case.doseUnit)).let { row ->
            same("${case.key} opens", case.held, row.start())
            same("${case.key} next", case.next, row.pick(row.start(), case.change ?: case.drug))
            assertTrue("${case.key} shows its dose", sheet(row, row.start()).asksDose)
        }
    }

    /** The ask as Kotlin writes it reads as the iPhone's does. */
    @Test
    fun saveDoesWhatHealthCoreSays() {
        val cases = json.decodeFromString<Saves>(testText("medicine-sheet-save-cases.json")).cases
        assertTrue(cases.size >= 35)
        for (case in cases) {
            val row = row(case.key, case.record)
            case.opens?.let { same("opens: ${case.name}", it, row.start()) }
            assertEquals(case.name, MedicineSheetSave(case.kind, case.answer), runBlocking { engine.save(row, case.held) })
        }
    }
}
