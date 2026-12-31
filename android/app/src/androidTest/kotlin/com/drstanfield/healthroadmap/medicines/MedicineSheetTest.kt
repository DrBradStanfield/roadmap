package com.drstanfield.healthroadmap.medicines

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelected
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.plain
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.MAYBE_SAVED
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private val rosuvastatin = Med("statin", "rosuvastatin", 5.0)
private val save = hasText("Save") and hasClickAction()

/** US-83 AC5. A medicine's sheet: its status, medicine and dose, saved together. */
class MedicineSheetTest : MedicinePages() {
    /** Statins, ezetimibe, PCSK9, bempedoic acid alone and with ezetimibe, GLP-1, SGLT2 and metformin, each at every strength the engine lists. */
    @Test
    fun everyChoiceOfEveryRowSavesAndShows() {
        show(taking(Med("metformin", "xr_1000")))
        val rows = medicines
        assertEquals(listOf("statin", "ezetimibe", "pcsk9i", "bempedoic_acid", "glp1", "sglt2i", "metformin"), rows.map { it.key })
        assertTrue("the combination", rows.flatMap { it.choices }.any { it.value == "bempedoic_acid_ezetimibe" && it.doses == listOf(180.0) })
        for (row in rows) {
            var changes = history(row.key).size
            fun saved(name: String, drug: String?, dose: Double?) {
                tapBar("Save")
                assertTrue("$name closes", closed)
                val now = checkNotNull(stored(row.key)) { name }
                if (drug != null) assertEquals(name, drug, now.drug)
                assertEquals(name, dose to dose?.let { "mg" }, now.dose to now.unit)
                // Metformin has a row only while it is taken.
                medicines.find { it.key == row.key }.let { now ->
                    assertEquals(name, row.key == "metformin" && drug == "not_tolerated", now == null)
                    now?.let { toList(line(it)) }
                }
                assertEquals("$name in the history", ++changes, history(row.key).size)
            }
            for (choice in row.choices.filter { row.key != "metformin" || it.value != "xr_1000" }) for (dose in choice.doses.ifEmpty { listOf(null) } + listOfNotNull(if (choice.doses.isEmpty()) null else "none")) {
                openSheet(row.key)
                choose("Taking")
                if (row.choices.size > 1) choose(choice.label)
                if (dose is Double) choose("${dose.plain()} mg") else if (dose != null || row.typedDose) choose("Not sure")
                saved("${choice.value} $dose", choice.value, dose as? Double)
                assertEquals("taking", medicine(row.key).status)
                if (dose == "none") assertFalse("not sure is no number", "0" in medicine(row.key).summary.orEmpty())
            }
            openSheet(row.key)
            choose("Not tolerated")
            saved("${row.key} not tolerated", "not_tolerated", null)
            if (row.key == "metformin") show(taking(Med("metformin", "xr_1000")))
            openSheet(row.key)
            choose("Not taking")
            tapBar("Save")
            assertEquals("${row.key} not taking", null, stored(row.key)?.dose)
            assertEquals(if (row.key == "metformin") null else "Not taking", medicines.find { it.key == row.key }?.summary)
        }
    }

    @Test
    fun aRowWithNothingSavedOpensOnTakingAndWaitsForAChoice() {
        show(taking())
        openSheet("statin")
        stage.onNode(hasText("Taking") and hasClickAction()).assertIsSelected()
        assertEquals("no medicine and no dose is picked", 1, count(isSelected()))
        assertEquals("no strength before a medicine", 0, count(hasText("Dose")))
        stage.onNode(save).assertIsNotEnabled()
        choose("Pravastatin")
        assertEquals(listOf(1, 1, 0), listOf("20 mg", "40 mg", "10 mg").map { count(hasText(it)) })
        stage.onNode(save).assertIsNotEnabled()
        choose("40 mg")
        stage.onNode(hasText("40 mg") and hasClickAction()).assertIsSelected().assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.RadioButton))
        choose("Not taking")
        assertEquals("only Taking asks for a medicine and a dose", 0 to 0, count(hasText("Medicine")) to count(hasText("Dose")))
        choose("Taking")
        tapBar("Save")
        assertEquals(listOf(Med("statin", "pravastatin", 40.0)) to listOf<String?>("started"), stored to history("statin"))
        assertEquals(1, files.disk.recordsWritten)
    }

    @Test
    fun aSwitchedMedicineKeepsOnlyADoseItOffers() {
        show(taking(rosuvastatin))
        openSheet("statin")
        val before = sheet
        choose("Atorvastatin")
        assertEquals(null, sheet.draft.dose)
        stage.onNode(save).assertIsNotEnabled()
        // A strength of the medicine picked before, tapped as the new one was picked.
        send(MedicinesEvent.Asked(before.opened, MedicineEvent.DosePicked(Dose.Listed(5.0))))
        rests()
        assertEquals(null, sheet.draft.dose)
        choose("10 mg")
        choose("Simvastatin")
        stage.onNode(hasText("10 mg") and hasClickAction()).assertIsSelected()
        tapBar("Save")
        assertEquals(listOf(Med("statin", "simvastatin", 10.0)) to listOf<String?>("switched"), stored to history("statin"))
    }

    /** Each opens, is saved untouched, and is as it was: a listed, a typed, an unknown and an unlisted dose, other units, a status and an unknown medicine. */
    @Test
    fun anUntouchedSheetWritesNothing() {
        val meds = arrayOf(
            Med("statin", "atorvastatin", 15.0), Med("ezetimibe", "ezetimibe", 10.0, "mcg"), Med("pcsk9i", "yes", 140.0), Med("bempedoic_acid", "bempedoic_acid_ezetimibe", 90.0),
            Med("glp1", "semaglutide_injection", null, null), Med("sglt2i", "none"), Med("metformin", "ir_500", 500.0),
        )
        for ((record, keys) in listOf(taking(*meds) to meds.map { it.key }, taking(rosuvastatin.copy(unit = "mg weekly"), Med("ezetimibe", "yes"), Med("glp1", "not_tolerated")) to listOf("statin", "ezetimibe", "glp1"))) {
            show(record)
            val before = files.record.readText()
            val written = files.disk.recordsWritten
            for (key in keys) {
                openSheet(key)
                stage.onNode(save).assertIsEnabled()
                tapBar("Save")
                assertTrue(key, closed)
            }
            assertEquals(before to written, files.record.readText() to files.disk.recordsWritten)
        }
    }

    @Test
    fun anUnlistedDoseIsShownInItsOwnUnitAndNeverTurnedIntoAnother() {
        show(taking(Med("ezetimibe", "ezetimibe", 10.0, "mcg"), Med("pcsk9i", "yes", 1.0, "mL"), Med("bempedoic_acid", "bempedoic_acid", 90.0), Med("statin", "atorvastatin", 10.0, "mL")))
        for ((key, words) in listOf("ezetimibe" to "10 mcg", "pcsk9i" to "1 mL", "bempedoic_acid" to "90 mg")) {
            openSheet(key)
            waitFor(words)
            assertEquals("$key: no strength is picked for them", if (key == "bempedoic_acid") 2 else 1, count(isSelected()))
            tapBar("Cancel")
        }
        openSheet("statin")
        assertEquals("10 mL is not 10 mg", null, sheet.draft.dose)
        stage.onNode(save).assertIsNotEnabled()
        tapBar("Cancel")
        openSheet("bempedoic_acid")
        choose("Bempedoic acid with Ezetimibe (Nexlizet)")
        assertEquals("90 mg was the other medicine's", 0, count(hasText("90 mg")))
        stage.onNode(save).assertIsNotEnabled()
        tapBar("Cancel")
        assertEquals(0, files.disk.recordsWritten)
        openSheet("ezetimibe")
        choose("10 mg")
        tapBar("Save")
        assertEquals(Med("ezetimibe", "ezetimibe", 10.0), stored("ezetimibe"))
    }

    @Test
    fun anotherDoseIsTypedAndTheEngineReadsIt() {
        show(taking(rosuvastatin))
        openSheet("statin")
        choose("Other")
        assertEquals(Dose.Typed(""), sheet.draft.dose)
        stage.onNode(save).assertIsNotEnabled()
        for (waits in listOf("0", ",")) {
            typeDose(waits)
            stage.onNode(save).assertIsNotEnabled()
        }
        typeDose("12000")
        tapBar("Save")
        waitFor("That is not an answer this medicine offers.")
        stage.onNode(hasText("That is not an answer this medicine offers.")).assertIsDisplayed()
        assertEquals(Dose.Typed("12000"), sheet.draft.dose)
        assertEquals(listOf(rosuvastatin), stored)
        typeDose("2,5")
        assertEquals("the words go with the next change", 0, count(hasText("That is not an answer this medicine offers.")))
        stage.onNode(hasText("Other") and hasClickAction()).assertIsSelected()
        choose("Other")
        assertEquals("what is typed stays", Dose.Typed("2,5"), sheet.draft.dose)
        tapBar("Save")
        assertEquals(listOf(rosuvastatin.copy(dose = 2.5)) to listOf<String?>("dose_changed"), stored to history("statin"))
        openSheet("statin")
        assertEquals(Dose.Typed("2.5"), sheet.draft.dose)
    }

    @Test
    fun aMedicineThatChangedElsewhereIsRefusedAndTheDraftStays() {
        show(taking(rosuvastatin, Med("ezetimibe", "ezetimibe", 10.0), Med("metformin", "xr_1000")))
        openSheet("statin")
        choose("20 mg")
        assertEquals("another medicine", SaveResult.Saved, elsewhere(EngineEdit.Medicine("ezetimibe", "notTaking", null, null)))
        assertEquals(SaveResult.Saved, elsewhere(EngineEdit.Medicine("statin", "taking", "atorvastatin", 40.0)))
        val theirs = files.record.readText()
        repeat(2) {
            tapBar("Save")
            waitFor(SharedWords.CHANGED)
        }
        assertEquals(Dose.Listed(20.0) to theirs, sheet.draft.dose to files.record.readText())
        tapBar("Cancel")
        openSheet("statin")
        assertEquals("it opens on theirs", MedicineDraft("taking", "atorvastatin", Dose.Listed(40.0)), sheet.draft)
        tapBar("Cancel")
        openSheet("metformin")
        choose("IR 500mg/day")
        assertEquals(SaveResult.Saved, elsewhere(EngineEdit.Medicine("metformin", "notTaking", null, null)))
        tapBar("Save")
        waitFor(SharedWords.CHANGED)
    }

    @Test
    fun aChangeToAnotherMedicineIsKeptAndTheSameAnswerIsNotSavedTwice() {
        show(taking(rosuvastatin, Med("ezetimibe", "ezetimibe", 10.0)))
        openSheet("statin")
        choose("20 mg")
        assertEquals(SaveResult.Saved, elsewhere(EngineEdit.Medicine("ezetimibe", "notTolerated", null, null)))
        tapBar("Save")
        assertEquals(listOf(rosuvastatin.copy(dose = 20.0), Med("ezetimibe", "not_tolerated")), stored)
        openSheet("statin")
        choose("40 mg")
        assertEquals(SaveResult.Saved, elsewhere(EngineEdit.Medicine("statin", "taking", "rosuvastatin", 40.0)))
        val written = files.disk.recordsWritten
        tapBar("Save")
        assertTrue(closed)
        assertEquals(written to 2, files.disk.recordsWritten to history("statin").size)
    }

    @Test
    fun aFullPhoneKeepsTheOldAnswerAndTheDraft() {
        show(taking(rosuvastatin))
        val before = files.record.readText()
        openSheet("statin")
        choose("20 mg")
        files.disk.isFull = true
        tapBar("Save")
        waitFor("That could not be saved.")
        assertEquals(before to Dose.Listed(20.0), files.record.readText() to sheet.draft.dose)
        files.disk.isFull = false
        tapBar("Save")
        assertEquals(rosuvastatin.copy(dose = 20.0) to 1, stored.single() to history("statin").size)
    }

    /** The record may hold the answer already. */
    @Test
    fun aSaveThatCouldNotBeConfirmedAddsNothingWhenTriedAgain() {
        show(taking(rosuvastatin))
        openSheet("statin")
        choose("20 mg")
        files.disk.folderSyncFails = true
        repeat(2) {
            tapBar("Save")
            waitFor(MAYBE_SAVED)
        }
        files.disk.folderSyncFails = false
        tapBar("Save")
        assertTrue(closed)
        assertEquals(rosuvastatin.copy(dose = 20.0) to 1, stored.single() to history("statin").size)
    }

    /** Its row goes with the answer, so nothing says which answer the record holds. */
    @Test
    fun metforminThatIsNotConfirmedIsRefusedWhenTriedAgain() {
        show(taking(Med("metformin", "xr_1000")))
        openSheet("metformin")
        choose("Not taking")
        files.disk.folderSyncFails = true
        tapBar("Save")
        waitFor(MAYBE_SAVED)
        files.disk.folderSyncFails = false
        val after = files.record.readText()
        tapBar("Save")
        waitFor(SharedWords.CHANGED)
        assertEquals(after, files.record.readText())
    }

    /** The iPhone's hints. */
    @Test
    fun aRowSaysWhatATapDoes() {
        show(taking(rosuvastatin))
        for ((key, does) in listOf("statin" to "Change this medicine", "ezetimibe" to "Record this medicine")) {
            val row = line(medicine(key))
            toList(row)
            assertEquals(key, does, stage.onNode(row).fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        }
    }

    @Test
    fun aDoubleTapSavesOnceAndNothingElseWorksMeanwhile() {
        show(taking(rosuvastatin))
        openSheet("statin")
        choose("Not tolerated")
        choose("Taking")
        choose("20 mg")
        val now = sheet
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain { repeat(2) { held.medicines.send(MedicinesEvent.Asked(now.opened, EntryEvent.Continued(now.turn.revision))) } }
            stage.waitForIdle()
            for (words in listOf("Save", "Cancel", "Not taking", "Atorvastatin", "40 mg", "Not sure")) stage.onNode(hasText(words) and hasClickAction()).assertIsNotEnabled()
            goBack()
            assertFalse(closed)
        } finally {
            go.countDown()
        }
        rests()
        assertEquals(Triple(1, 20.0, 1), Triple(files.disk.recordsWritten, stored.single().dose, history("statin").size))
    }

    /** What was asked of a sheet that has closed does nothing to the one open now. */
    @Test
    fun aLateAnswerIsNotTakenByAnotherSheet() {
        show(taking(rosuvastatin, Med("ezetimibe", "ezetimibe", 10.0)))
        openSheet("statin")
        val left = sheet
        tapBar("Cancel")
        send(MedicinesEvent.Asked(left.opened, EntryEvent.Saved(null)))
        assertTrue(closed)
        openSheet("ezetimibe")
        val open = sheet
        for (late in listOf(EntryEvent.Failed("No.", null), EntryEvent.Saved(null), EntryEvent.Continued(open.turn.revision), MedicineEvent.StatusPicked("notTaking"))) send(MedicinesEvent.Asked(left.opened, late))
        assertEquals(open, sheet)
        assertEquals(0, files.disk.recordsWritten)
    }

    @Test
    fun anEraseClosesTheSheetAndRefusesWhatItHeld() {
        show(taking(rosuvastatin))
        openSheet("statin")
        choose("20 mg")
        val left = sheet
        assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { store.erases() })
        waitUntil("the sheet goes") { closed }
        waitFor("Your health record and reminders are deleted.")
        assertEquals(0, count(hasText("Status")))
        val after = files.record.readText()
        // The same sheet again, as a window that had not heard of the erase would hold it.
        send(MedicinesEvent.Opened(left))
        waitUntil("it is judged") { sheet.turn.canSave }
        send(MedicinesEvent.Asked(left.opened, EntryEvent.Continued(sheet.turn.revision)))
        waitUntil("it is refused") { sheet.turn.words != null }
        assertEquals(after, files.record.readText())
        assertTrue(OnFile(after).isEmpty)
    }

    /** On the phones no suggestion turns on a medicine (US-77 AC2), so the cards stand and the chart is what changes. */
    @Test
    fun whatFollowsAChangeIsDrawn() {
        show(taking(Med("statin", "atorvastatin", 10.0)))
        fun cards() = runBlocking { store.opened() }.health.lines.mapNotNull { (it.content as? Content.Card)?.suggestion?.id }
        val before = cards()
        openSheet("statin")
        choose("Rosuvastatin")
        choose("20 mg")
        tapBar("Save")
        assertEquals(before, cards())
        val ldl = hasContentDescription("LDL", substring = true) and hasClickAction()
        toList(ldl)
        stage.onNode(ldl).performClick()
        stage.waitUntil(20_000) { count(hasText("Rosuvastatin", substring = true)) > 0 }
    }

    @Test
    fun everyStepIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            show(taking(rosuvastatin, Med("bempedoic_acid", "bempedoic_acid_ezetimibe", 180.0), Med("glp1", "semaglutide_injection", 0.25), Med("pcsk9i", "yes", 140.0)), dark = true)
            for (key in medicines.map { it.key }) {
                openSheet(key)
                stage.assertNothingIsCut()
                if (key == "statin") {
                    choose("Other")
                    stage.assertNothingIsCut()
                }
                choose("Not tolerated")
                stage.assertNothingIsCut()
                tapBar("Cancel")
                toList(line(medicine(key)))
                stage.assertNothingIsCut()
            }
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }
}
