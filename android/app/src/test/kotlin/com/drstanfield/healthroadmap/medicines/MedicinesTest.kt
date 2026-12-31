package com.drstanfield.healthroadmap.medicines

import com.drstanfield.healthroadmap.bridge.RecordMedicineChoice
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.medicines.MedicinesEvent.Asked
import com.drstanfield.healthroadmap.medicines.MedicinesEvent.Closed
import com.drstanfield.healthroadmap.medicines.MedicinesEvent.Erased
import com.drstanfield.healthroadmap.medicines.MedicinesEvent.Opened
import com.drstanfield.healthroadmap.record.OpenRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** US-83 AC5. A medicine's sheet, one state at a time. `MedicineTableTest` holds its rules to health-core's tables. */
class MedicinesTest {
    private val seen = OpenRecord("{}", emptyHealth(), emptyMap()).seen
    private val row = RecordMedicineRow(
        "statin", "cholesterol", "Statin", "taking", "Alphastatin 5 mg", "alphastatin", 5.0,
        choices = listOf(RecordMedicineChoice("alphastatin", "Alphastatin", listOf(5.0, 10.0)), RecordMedicineChoice("betastatin", "Betastatin", listOf(10.0))), typedDose = true,
    )
    private val opened = OpenMedicine(row, seen)
    private val reopened = OpenMedicine(row, seen)
    private val yes = Verdict(null, true, null)
    private val sheet = MedicineSheet(opened)
    private val open = Medicines.Open(sheet)
    private val judged = Medicines.Open(sheet.copy(turn = Turn(0, Entry.Judged(yes))))
    private val saving = sheet.copy(turn = Turn(1, Entry.Saving))
    private val busy = Medicines.Open(saving)

    @Test
    fun everyStateAnswersWhatCanReachIt() {
        val ten = MedicineEvent.DosePicked(Dose.Listed(10.0))
        val changed = sheet.copy(draft = sheet.draft.copy(dose = Dose.Listed(10.0)), turn = Turn(1))
        val table = listOf(
            Triple(Medicines.Idle, Opened(sheet), open to MedicineAsk(EntryEffect.Judge, sheet)),
            Triple(Medicines.Idle, Closed, Medicines.Idle to null),
            Triple(Medicines.Idle, Erased, Medicines.Idle to null),
            Triple(Medicines.Idle, Asked(opened, EntryEvent.Answered(0, yes)), Medicines.Idle to null),
            Triple(open, Opened(MedicineSheet(reopened)), open to null),
            Triple(open, Closed, Medicines.Idle to null),
            Triple(open, Erased, Medicines.Idle to null),
            Triple(open, Asked(opened, ten), Medicines.Open(changed) to MedicineAsk(EntryEffect.Judge, changed)),
            Triple(judged, Asked(opened, ten), Medicines.Open(changed) to MedicineAsk(EntryEffect.Judge, changed)),
            Triple(open, Asked(reopened, ten), open to null),
            Triple(open, Asked(opened, EntryEvent.Saved(null)), open to null),
            Triple(open, Asked(opened, EntryEvent.Answered(1, yes)), open to null),
            Triple(open, Asked(opened, EntryEvent.Answered(0, yes)), judged to null),
            Triple(open, Asked(opened, EntryEvent.Continued(0)), open to null),
            Triple(judged, Asked(opened, EntryEvent.Continued(0)), busy to MedicineAsk(EntryEffect.SaveAnswer, saving)),
            Triple(judged, Asked(reopened, EntryEvent.Continued(0)), judged to null),
            Triple(busy, Asked(opened, EntryEvent.Continued(0)), busy to null),
            Triple(busy, Asked(opened, ten), busy to null),
            Triple(busy, Asked(reopened, EntryEvent.Saved(null)), busy to null),
            Triple(busy, Closed, busy to null),
            Triple(busy, Asked(opened, EntryEvent.Saved(null)), Medicines.Idle to null),
            Triple(busy, Erased, Medicines.Idle to null),
        )
        for ((index, line) in table.withIndex()) assertEquals("row $index", line.third, transition(line.first, line.second))
    }

    @Test
    fun aRefusedSaveKeepsWhatIsPicked() {
        val draft = MedicineDraft("taking", "betastatin", Dose.Typed("7"))
        val (next, ask) = transition(Medicines.Open(saving.copy(draft = draft)), Asked(opened, EntryEvent.Failed("No.", null)))
        val now = (next as Medicines.Open).sheet
        assertEquals(listOf(draft, "No.", false), listOf(now.draft, now.turn.words, now.turn.busy))
        assertEquals(MedicineAsk(EntryEffect.Judge, now), ask)
    }

    @Test
    fun eachPickChangesOnlyWhatItMust() {
        fun after(vararg events: MedicineEvent) = events.fold(sheet) { now, event -> now.on(event).first }
        assertEquals("a strength the new one lacks goes", MedicineDraft("taking", "betastatin", null), after(MedicineEvent.DrugPicked("betastatin")).draft)
        assertEquals("one it offers stays", Dose.Listed(10.0), after(MedicineEvent.DosePicked(Dose.Listed(10.0)), MedicineEvent.DrugPicked("betastatin")).draft.dose)
        assertEquals("a late tap on the old one's strength", null, after(MedicineEvent.DrugPicked("betastatin"), MedicineEvent.DosePicked(Dose.Listed(5.0))).draft.dose)
        assertEquals("the status can go back", sheet.draft, after(MedicineEvent.StatusPicked("notTaking"), MedicineEvent.StatusPicked("taking")).draft)
        assertEquals("the same pick is no change", sheet to null, sheet.on(MedicineEvent.StatusPicked("taking")))
    }

    @Test
    fun nothingPrintsAMedicine() {
        val pick = MedicineEvent.DrugPicked("betastatin")
        val things = listOf(sheet, open, sheet.draft, opened, Dose.Listed(5.0), Dose.Held(5.0), Dose.Typed("5"), pick, MedicineEvent.StatusPicked("notTaking"), MedicineEvent.DosePicked(Dose.Typed("5")),
            Opened(sheet), Asked(opened, pick), MedicineAsk(EntryEffect.Judge, sheet))
        for (thing in things) assertFalse("$thing", listOf("statin", "taking", "Taking", "5").any { it in "$thing".substringBefore('@') })
    }
}
