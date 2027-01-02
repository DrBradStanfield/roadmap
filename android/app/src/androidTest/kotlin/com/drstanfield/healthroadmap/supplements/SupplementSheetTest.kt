package com.drstanfield.healthroadmap.supplements

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.assertNothingIsCut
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
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private val creatine = Taken("creatine", "Creatine", 5.0, "g")
private const val DOSE_REFUSED = "Enter a dose greater than 0 and no more than 99999, with up to two decimal places. This dose was not saved."

/** US-83 AC5. One supplement's page: which one it is, its dose and unit, and stopping it. */
class SupplementSheetTest : SupplementPages() {
    @Test
    fun theNameDoseAndUnitAreSavedTogether() {
        show(taking(creatine))
        openEntry("5 g")
        assertEquals("5 is written 5", SupplementDraft("", "5", "g"), sheet.draft)
        typeWords(" Brand X ")
        typeDose("30")
        pickUnit("mg")
        tapBar("Save")
        assertEquals(listOf(Taken("creatine", "Brand X", 30.0, "mg")), stored)
        waitFor("Brand X")
        waitFor("30 mg")
        openEntry("Brand X")
        assertEquals(SupplementDraft("Brand X", "30", "mg"), sheet.draft)
        typeWords("  ")
        tapBar("Save")
        assertEquals("an emptied name is the row's own", listOf(Taken("creatine", "Creatine", 30.0, "mg")), stored)
    }

    @Test
    fun anOwnSupplementTakesADoseAndIsNotAskedWhichOneItIs() {
        show(taking(Taken("custom_root", "Invented Root", null, null)))
        openEntry("Invented Root")
        assertEquals(0, count(hasText("Which one? (optional)")))
        typeDose("2")
        tapBar("Save")
        waitFor("Choose a unit.")
        pickUnit("mg")
        assertEquals("the words go with the next change", 0, count(hasText("Choose a unit.")))
        typeDose("0")
        assertEquals("not before Save", 0, count(hasText(DOSE_REFUSED)))
        tapBar("Save")
        waitFor(DOSE_REFUSED)
        assertEquals("0", sheet.draft.dose)
        typeDose("99999.99")
        assertEquals("the box does not take it", "0", sheet.draft.dose)
        assertEquals(0, files.disk.recordsWritten)
        typeDose("2,5")
        tapBar("Save")
        assertEquals(listOf(Taken("custom_root", "Invented Root", 2.5, "mg")), stored)
    }

    @Test
    fun aDoseIsCleared() {
        show(taking(creatine))
        openEntry("5 g")
        typeDose("")
        pickUnit("Not set")
        tapBar("Save")
        assertEquals(listOf(creatine.copy(dose = null, unit = null)), stored)
        waitFor("Add dose")
    }

    /** The unit is not in the list and the dose has more decimals than one typed now may have. */
    @Test
    fun anUnusualDoseAndUnitAreNotRewritten() {
        val odd = Taken("creatine", "Creatine", 3.12345, "scoops")
        show(taking(odd))
        val before = files.record.readText()
        openEntry("3.12345 scoops")
        assertEquals("3.12345" to "scoops", sheet.draft.run { dose to unit })
        tapBar("Save")
        assertEquals("nothing changed, so nothing is written", 0 to before, files.disk.recordsWritten to files.record.readText())
        openEntry("3.12345 scoops")
        typeWords("Brand X")
        tapBar("Save")
        assertEquals(listOf(odd.copy(name = "Brand X")), stored)
        openEntry("Brand X")
        pickUnit("g")
        tapBar("Save")
        assertEquals(listOf(Taken("creatine", "Brand X", 3.12345, "g")), stored)
    }

    /** Both are asked for before either is saved. */
    @Test
    fun aNameAndADoseSavedAtOnceKeepBoth() {
        show(taking(creatine))
        val seen = runBlocking { store.opened().seen }
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        val results = runBlocking {
            val saves = listOf(SupplementChange.Amend("creatine", "Brand X", null), SupplementChange.Amend("creatine", null, Dosed(30.0, "mg"))).map { change -> async { store.save(seen) { change.editOf(it.health) } } }
            async { go.countDown() }
            saves.map { it.await() }
        }
        assertEquals(listOf(SaveResult.Saved, SaveResult.Saved), results)
        assertEquals(listOf(Taken("creatine", "Brand X", 30.0, "mg")), stored)
    }

    @Test
    fun aDoseSavedAfterItIsStoppedDoesNotStartItAgain() {
        show(taking(creatine))
        openEntry("5 g")
        typeDose("7")
        assertEquals(SaveResult.Saved, change(SupplementChange.Stop("creatine")))
        tapBar("Save")
        waitFor("That could not be saved.")
        assertEquals(listOf(creatine.copy(status = "stopped")), stored)
        assertEquals("7", sheet.draft.dose)
        assertEquals(1, files.disk.recordsWritten)
    }

    @Test
    fun itIsStoppedOnlyAfterYes() {
        show(taking(creatine))
        openEntry("5 g")
        typeDose("9")
        tap("Stop taking Creatine")
        waitFor("Stop taking Creatine?")
        tapInDialog("Cancel")
        rests()
        assertEquals("9" to 0, sheet.draft.dose to files.disk.recordsWritten)
        tap("Stop taking Creatine")
        waitFor("Stop taking Creatine?")
        tapInDialog("Stop taking")
        rests()
        assertEquals("what was typed is not saved with it", listOf(creatine.copy(status = "stopped")), stored)
        assertEquals(listOf<String?>("stopped"), history("creatine"))
        assertEquals(Supplements.Idle(), held.supplements.state)
        toList(hasText("Taking again"))
    }

    @Test
    fun aDoseThatIsNotConfirmedSaysSoUntilItIs() {
        show(taking(creatine))
        openEntry("5 g")
        typeDose("7")
        files.disk.folderSyncFails = true
        repeat(2) {
            tapBar("Save")
            waitFor(MAYBE_SAVED)
        }
        files.disk.folderSyncFails = false
        tapBar("Save")
        assertEquals(Supplements.Idle(), held.supplements.state)
        assertEquals(listOf(creatine.copy(dose = 7.0)) to 1, stored to history("creatine").size)
    }

    @Test
    fun aFullPhoneKeepsTheOldEntryAndTheDraft() {
        show(taking(creatine))
        val before = files.record.readText()
        openEntry("5 g")
        typeDose("7")
        typeWords("Brand X")
        files.disk.isFull = true
        tapBar("Save")
        waitFor("That could not be saved.")
        assertEquals(before to SupplementDraft("Brand X", "7", "g"), files.record.readText() to sheet.draft)
        tap("Stop taking Creatine")
        waitFor("Stop taking Creatine?")
        tapInDialog("Stop taking")
        rests()
        waitFor("That could not be saved.")
        assertEquals(before to SupplementDraft("Brand X", "7", "g"), files.record.readText() to sheet.draft)
        files.disk.isFull = false
        tapBar("Save")
        assertEquals(listOf(Taken("creatine", "Brand X", 7.0, "g")), stored)
    }

    @Test
    fun aDoubleTapSavesOnceAndNothingElseWorksMeanwhile() {
        show(taking(creatine))
        openEntry("5 g")
        typeDose("7")
        val page = sheet
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain { repeat(2) { held.supplements.send(SupplementsEvent.Asked(page.opened, EntryEvent.Continued(page.turn.revision))) } }
            stage.waitForIdle()
            for (words in listOf("Save", "Cancel", "Stop taking Creatine", "Unit")) stage.onNode(hasText(words) and hasClickAction()).assertIsNotEnabled()
            goBack()
            assertTrue(held.supplements.state is Supplements.Open)
        } finally {
            go.countDown()
        }
        rests()
        assertEquals(1 to 7.0, files.disk.recordsWritten to stored.single().dose)
    }

    /** What was asked of a page that has closed does nothing to the one open now. */
    @Test
    fun aLateAnswerIsNotTakenByAnotherPage() {
        show(taking(creatine))
        openEntry("5 g")
        val closed = sheet
        tapBar("Cancel")
        send(SupplementsEvent.Asked(closed.opened, EntryEvent.Saved(null)))
        assertEquals(Supplements.Idle(), held.supplements.state)
        openEntry("5 g")
        typeDose("8")
        val open = sheet
        for (late in listOf(EntryEvent.Failed("No.", null), EntryEvent.Saved(null), SupplementEvent.DraftChanged(closed.draft.copy(dose = "1")))) send(SupplementsEvent.Asked(closed.opened, late))
        assertEquals(open, sheet)
        assertEquals(0, files.disk.recordsWritten)
    }

    /** Also the question that asks before one is stopped, the search, and a tap that comes after. */
    @Test
    fun anEraseClosesWhateverIsOpen() {
        for (which in listOf("page", "question", "search")) {
            // The tour after an erase pulls the list back.
            files.folder.listFiles()?.forEach { it.deleteRecursively() }
            show(taking(creatine))
            if (which == "search") openSearch() else openEntry("5 g")
            val page = (held.supplements.state as Supplements.Open).page
            if (which == "question") {
                tap("Stop taking Creatine")
                waitFor("Stop taking Creatine?")
            }
            assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { store.erases() })
            waitUntil("$which goes") { held.supplements.state == Supplements.Idle() }
            waitFor("Your health record and reminders are deleted.")
            val after = files.record.readText()
            assertEquals(0, count(hasText("Dose")) + count(hasText("Stop taking Creatine?")) + count(hasText("Add a supplement")))
            send(SupplementsEvent.Confirmed)
            send(SupplementsEvent.Tapped(Tap(SupplementChange.Tick("creatine"), page.opened.seen)))
            waitUntil("the late tick is refused") { (held.supplements.state as? Supplements.Idle)?.words != null }
            assertEquals(after, files.record.readText())
            assertTrue(OnFile(after).isEmpty)
        }
    }

    @Test
    fun everyPageIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            show(taking(creatine.copy(name = "Brand X"), Taken("custom_root", "Invented Root", 2.0, "mg"), Taken("zinc", "Zinc", 15.0, "mg", "stopped")), dark = true)
            for (words in listOf("Brand X", "Invented Root", "Taking again")) {
                toList(hasText(words))
                stage.assertNothingIsCut()
            }
            openEntry("Brand X")
            stage.assertNothingIsCut()
            tap("Stop taking Brand X")
            waitFor("Stop taking Brand X?")
            stage.assertNothingIsCut()
            tapInDialog("Cancel")
            rests()
            tapBar("Cancel")
            openSearch()
            typeWords("vitamin")
            stage.assertNothingIsCut()
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }
}
