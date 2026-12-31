package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import java.time.LocalDate
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Adding, correcting and replacing one value, on the made-up record. */
class ValuesModelTest {
    private val run = ValuesStage("values-model")
    private val today = LocalDate.now().toString()

    @After
    fun leave() {
        run.stage.clear()
    }

    private fun active(test: String) = stored(run.text, test).filter { it.status == "active" }

    @Test
    fun aMeasurementABloodTestAndALabsOwnTestAreEachAdded() {
        run.open()
        for ((test, typed) in listOf("weight" to 80.25, "ldl" to 2.1, "ferritin" to 120.0)) {
            val before = stored(run.text, test)
            run.sheet(test)
            assertFalse("$test, nothing typed", run.shown.turn.canSave)
            run.type("$typed")
            run.save()
            assertTrue(test, run.isClosed)
            val rows = stored(run.text, test)
            val added = rows.single { row -> before.none { it.id == row.id } }
            assertEquals(test, listOf(typed, today, null, before.last().unit), added.run { listOf(value, day, corrects, unit) })
            assertEquals(test, before.map { it.id to it.value }, rows.filter { it.id != added.id }.map { it.id to it.value })
        }
        assertEquals(3, run.disk.recordsWritten)
    }

    @Test
    fun aValueIsAddedOnTheDayPicked() {
        run.open()
        run.sheet("weight")
        run.type("83")
        run.day("2026-05-04")
        run.save()
        assertEquals(83.0, active("weight").single { it.day == "2026-05-04" }.value, 0.0)
    }

    @Test
    fun aCorrectionAddsARowAndKeepsTheOldOneAsAMistake() {
        run.open()
        for ((test, day, typed) in listOf(Triple("weight", "2026-11-20", 81.0), Triple("ldl", "2026-10-28", 2.6), Triple("ferritin", "2026-10-28", 150.0))) {
            val old = active(test).single { it.day == day }
            run.sheet(test, correcting = day)
            assertEquals(test, old.value, checkNotNull(run.shown.shown.now).toDouble(), 0.0)
            run.type("$typed")
            run.save()
            val rows = stored(run.text, test).filter { it.day == day }
            assertEquals(test, listOf(old.value to "entered-in-error"), rows.filter { it.id == old.id }.map { it.value to it.status })
            assertEquals(test, listOf(typed to old.id), rows.filter { it.status == "active" }.map { it.value to it.corrects })
        }
    }

    @Test
    fun aDayThatHoldsAValueIsReplacedOnlyWhenAsked() {
        run.open()
        for ((test, day, typed) in listOf(Triple("weight", "2026-11-20", 81.0), Triple("ldl", "2026-10-28", 2.6), Triple("ferritin", "2026-10-28", 150.0))) {
            val before = run.text
            val old = active(test).single { it.day == day }
            run.sheet(test)
            run.type("$typed")
            run.day(day)
            run.save()
            assertTrue(test, run.shown.turn.entry is Entry.Occupied)
            run.ask(EntryEvent.Declined)
            assertEquals(test, "$typed", run.shown.text)
            assertEquals(test, before, run.text)
            run.save()
            run.ask(EntryEvent.Replaced)
            assertTrue(test, run.isClosed)
            val rows = stored(run.text, test).filter { it.day == day }
            assertEquals(test, "entered-in-error", rows.single { it.id == old.id }.status)
            assertEquals(test, listOf(typed to old.id), rows.filter { it.status == "active" }.map { it.value to it.corrects })
        }
    }

    @Test
    fun cancelWritesNothing() {
        run.open()
        run.sheet("weight")
        run.type("80")
        run.send(ValuesEvent.Closed)
        assertTrue(run.isClosed)
        assertEquals(StoreStage.sample, run.text)
    }

    @Test
    fun aRefusedNumberStaysWithTheEnginesWords() {
        run.open()
        run.sheet("weight")
        run.type("999")
        assertTrue("${run.words}", "300" in run.words.orEmpty())
        assertFalse(run.shown.turn.canSave)
        run.type("8,,")
        assertFalse(run.shown.turn.canSave)

        // More digits could still bring it inside the limits, so the engine waits for Save to say so.
        run.type("1")
        assertNull(run.words)
        run.save()
        assertTrue("${run.words}", "20" in run.words.orEmpty())
        assertEquals("1", run.shown.text)
        run.type("80")
        assertNull(run.words)
        assertEquals(StoreStage.sample, run.text)
    }

    @Test
    fun aSaveThatFailsKeepsWhatWasTypedAndSaysSo() {
        val disk = run.disk
        for ((name, set) in listOf<Pair<String, (Boolean) -> Unit>>("full" to { disk.isFull = it }, "other" to { disk.throwsAfterRecord = it }, "not confirmed" to { disk.folderSyncFails = it })) {
            run.open()
            run.sheet("weight")
            run.type("80.25")
            set(true)
            run.save()
            assertEquals(name, listOf("80.25", if (name == "not confirmed") SharedWords.NOT_CONFIRMED else SharedWords.NOT_SAVED, true), run.shown.run { listOf(text, run.words, turn.canSave) })
            set(false)
            run.save()
            // A number that did reach the record is on that day already.
            if (!run.isClosed) run.ask(EntryEvent.Replaced)
            assertTrue(name, run.isClosed)
            assertEquals(name, listOf(80.25), active("weight").filter { it.day == today }.map { it.value })
        }
    }

    /** The correction did reach the record, so the row it names is a mistake already. */
    @Test
    fun aCorrectionThatIsNotConfirmedSaysSoAndIsNeverMadeTwice() {
        run.open()
        run.sheet("weight", correcting = "2026-11-20")
        run.type("81")
        run.disk.folderSyncFails = true
        run.save()
        assertEquals(listOf("81", SharedWords.NOT_CONFIRMED), listOf(run.shown.text, run.words))
        run.disk.folderSyncFails = false
        val after = run.text
        run.save()
        assertEquals("81", run.shown.text)
        assertFalse(run.words.isNullOrEmpty())
        assertEquals(after, run.text)
        assertEquals(listOf(81.0), active("weight").filter { it.day == "2026-11-20" }.map { it.value })
    }

    @Test
    fun aDoubleTapSavesOnce() {
        run.open()
        run.sheet("weight")
        run.type("80.25")
        val revision = run.shown.turn.revision
        onMain { repeat(2) { run.model.send(ValuesEvent.Asked(EntryEvent.Continued(revision))) } }
        run.rests()
        assertTrue(run.isClosed)
        assertEquals(1 to 1, run.disk.recordsWritten to active("weight").count { it.day == today })
    }

    @Test
    fun aLateAnswerNeverSavesTheNumberThatWasThereBefore() {
        val asked = mutableListOf<Pair<ValueSheet, CompletableDeferred<Verdict?>>>()
        var holding = false
        run.open { sheet, editing -> if (holding) CompletableDeferred<Verdict?>().also { asked += sheet to it }.await() else run.store.values.judge(sheet, editing) }
        run.sheet("weight")
        holding = true
        for (text in listOf("80", "80,,")) onMain { run.model.send(ValuesEvent.Asked(ValueEvent.TextChanged(text))) }
        waitUntil("both are asked") { asked.size == 2 }
        for ((sheet, answer) in asked) {
            val judged = runBlocking { run.store.values.judge(sheet, true) }
            assertEquals(sheet.text == "80", judged?.canSave)
            onMain { answer.complete(judged) }
            onMain { run.model.send(ValuesEvent.Asked(EntryEvent.Continued(sheet.turn.revision))) }
        }
        run.rests()
        assertEquals("80,," to false, run.shown.run { text to turn.canSave })
        assertEquals(StoreStage.sample, run.text)
    }

    @Test
    fun whatIsSavedIsWhatTheEngineSaysAtTheSave() {
        run.open { sheet, editing -> run.store.values.judge(sheet, editing)?.let { if (editing) it.copy(editJson = it.editJson?.replace("80", "90")) else it } }
        run.sheet("weight")
        run.type("80")
        run.save()
        assertEquals(80.0, active("weight").last().value, 0.0)
    }

    @Test
    fun anEditThatCannotBeReadIsNotSaved() {
        run.open { sheet, editing -> run.store.values.judge(sheet, editing)?.copy(editJson = """{"kind":"later"}""") }
        run.sheet("weight")
        run.type("80")
        run.save()
        assertEquals(listOf("80", SharedWords.NOT_SAVED), listOf(run.shown.text, run.words))
        assertEquals(StoreStage.sample, run.text)
    }

    @Test
    fun aSheetFromBeforeAnEraseSavesNothingEvenAfterItsUnitChanges() {
        for (correcting in listOf(null, "2026-10-28")) {
            run.open()
            run.sheet("ldl", correcting)
            run.type("2.2")
            val old = run.shown.shown
            run.eraseElsewhere()
            run.save()
            run.isDropped()
            run.sheet(old)
            run.type("2.2")
            run.save()
            val erased = "Your record changed while this was open, so this was not saved. Close this and enter the value again."
            assertEquals(listOf("2.2", erased), listOf(run.shown.text, run.words))
            val after = run.text
            run.ask(ValueEvent.UnitTapped("conventional"))
            run.type("100")
            run.save()
            assertEquals(erased, run.words)
            assertEquals(after, run.text)
        }
    }
}
