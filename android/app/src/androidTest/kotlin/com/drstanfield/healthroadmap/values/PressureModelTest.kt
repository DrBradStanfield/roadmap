package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import java.time.LocalDate
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5, US-03 AC13 and AC14, US-02 AC16. A blood pressure added, corrected and replaced, on the made-up record. */
class PressureModelTest {
    private val run = ValuesStage("pressure-model")
    private val today = LocalDate.now().toString()

    @After
    fun leave() {
        run.stage.clear()
    }

    private val order = "The top number (systolic) must be higher than the bottom number (diastolic)."
    private val halves = listOf("systolic_bp", "diastolic_bp")
    private fun active(day: String) = halves.map { half -> stored(run.text, half).filter { it.day == day && it.status == "active" }.map { it.value } }
    private val savedDay get() = run.page(BLOOD_PRESSURE).history.rows.first { it.status == "active" && it.pairIds?.size == 2 }.day

    private fun type(top: String?, bottom: String?) {
        top?.let { run.ask(ValueEvent.TextChanged(it)) }
        bottom?.let { run.ask(ValueEvent.TextChanged(it, bottom = true)) }
    }

    @Test
    fun bothNumbersAreAddedInOneSave() {
        run.open()
        val before = halves.map { stored(run.text, it).size }
        run.sheet(BLOOD_PRESSURE)
        assertFalse(run.shown.turn.canSave)
        type("128", null)
        assertFalse("half a blood pressure", run.shown.turn.canSave)
        type(null, "82")
        run.save()
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(128.0), listOf(82.0)), active(today))
        assertEquals(before.map { it + 1 }, halves.map { stored(run.text, it).size })
        assertEquals(1, run.disk.recordsWritten)
    }

    @Test
    fun aCorrectionChangesOneNumberAndKeepsTheOldPairAsAMistake() {
        run.open()
        val day = savedDay
        val old = halves.map { half -> stored(run.text, half).single { it.day == day && it.status == "active" } }
        run.sheet(BLOOD_PRESSURE, correcting = day)
        assertEquals(old.map { it.value }, run.shown.run { listOf(text, bottom) }.map { it.toDouble() })
        type("119", null)
        run.save()
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(119.0), listOf(old[1].value)), active(day))
        assertEquals("entered-in-error" to old[0].value, stored(run.text, "systolic_bp").single { it.id == old[0].id }.run { status to value })
        assertEquals(old[0].id, stored(run.text, "systolic_bp").single { it.day == day && it.status == "active" }.corrects)
        assertEquals(1, run.disk.recordsWritten)
    }

    /** The page shows 128.4 as 128. */
    @Test
    fun aNumberLeftAloneIsSavedAsItIsStored() {
        run.open()
        val day = savedDay
        val id = stored(run.text, "systolic_bp").single { it.day == day && it.status == "active" }.id
        run.open(rowChanged(run.text, id, "value", JsonPrimitive(128.4)))
        run.sheet(BLOOD_PRESSURE, correcting = day)
        assertEquals("128", run.shown.text)
        type(null, "84")
        run.save()
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(128.4), listOf(84.0)), active(day))
    }

    /** Saved before both numbers were asked for. */
    @Test
    fun aDayWithOneNumberIsCompleted() {
        run.open()
        val day = savedDay
        run.open(withoutDiastolic(run.text, day))
        run.sheet(BLOOD_PRESSURE, correcting = day)
        val top = active(day)[0].single()
        assertEquals(top to "", run.shown.run { text.toDouble() to bottom })
        assertFalse(run.shown.turn.canSave)
        type(null, "77")
        run.save()
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(top), listOf(77.0)), active(day))
    }

    @Test
    fun numbersTheEngineRefusesHoldSaveAndSayWhy() {
        run.open()
        run.sheet(BLOOD_PRESSURE)
        for ((top, bottom, words) in listOf(
            Triple("999", "80", "250 mmHg"), Triple("120", "200", "150 mmHg"),
            Triple("100", "120", order), Triple("90", "90", order),
        )) {
            type(top, bottom)
            assertTrue("$top/$bottom says ${run.words}", words in run.words.orEmpty())
            assertFalse("$top/$bottom", run.shown.turn.canSave)
        }
        type("120", "1")
        assertNull("more digits could still fit", run.words)
        run.ask(ValueEvent.Focused(bottom = false))
        assertNotNull("the box is left", run.words)
        assertEquals(StoreStage.sample, run.text)
    }

    @Test
    fun aDayThatHoldsAReadingIsReplacedOnlyWhenAsked() {
        run.open()
        val day = savedDay
        val before = active(day)
        run.sheet(BLOOD_PRESSURE)
        type("131", "84")
        run.day(day)
        run.save()
        assertTrue(run.isAsking)
        run.ask(EntryEvent.Declined)
        assertEquals(listOf("131", "84"), run.shown.run { listOf(text, bottom) })
        assertEquals(before, active(day))
        assertEquals(0, run.disk.recordsWritten)
        run.save()
        run.ask(EntryEvent.Replaced)
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(131.0), listOf(84.0)), active(day))
    }

    @Test
    fun aReadingThatChangedElsewhereIsNeitherCorrectedNorAskedAbout() {
        run.open()
        val day = savedDay
        run.sheet(BLOOD_PRESSURE, correcting = day)
        val sheet = run.shown
        type("119", "77")
        val id = stored(run.text, "systolic_bp").single { it.day == day && it.status == "active" }.id
        run.changeElsewhere { rowChanged(it, id, "status", JsonPrimitive("entered-in-error")) }
        run.save()
        assertEquals(listOf("119", "77"), run.shown.run { listOf(text, bottom) })
        assertTrue(run.shown.turn.entry is Entry.Judged)
        assertFalse(run.shown.turn.words.isNullOrEmpty())
        assertFalse(119.0 in active(day)[0])
        assertEquals(sheet.shown, run.shown.shown)
    }

    @Test
    fun aSheetFromBeforeAnEraseSavesNothing() {
        run.open()
        run.sheet(BLOOD_PRESSURE)
        type("128", "82")
        val old = run.shown.shown
        run.eraseElsewhere()
        run.save()
        run.isDropped()
        assertEquals(listOf(emptyList<Double>(), emptyList()), active(today))
        run.sheet(old)
        type("128", "82")
        run.save()
        assertEquals(listOf(emptyList<Double>(), emptyList()), active(today))
        assertFalse(run.shown.turn.words.isNullOrEmpty())
    }

    @Test
    fun aSaveThatFailsKeepsBothNumbersAndADoubleTapSavesOnce() {
        run.open()
        run.sheet(BLOOD_PRESSURE)
        type("128", "82")
        run.disk.isFull = true
        run.save()
        assertEquals(listOf("128", "82", SharedWords.NOT_SAVED), run.shown.run { listOf(text, bottom, run.words) })
        run.disk.isFull = false
        val revision = run.shown.turn.revision
        onMain { repeat(2) { run.model.send(ValuesEvent.Asked(EntryEvent.Continued(revision))) } }
        run.rests()
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(128.0), listOf(82.0)), active(today))
        assertEquals(1, run.disk.recordsWritten)
    }

    @Test
    fun aPressureThatIsNotConfirmedSaysSoAndIsReplacedOnlyWhenAsked() {
        run.open()
        run.sheet(BLOOD_PRESSURE)
        type("128", "82")
        run.disk.folderSyncFails = true
        run.save()
        assertEquals(listOf("128", "82", SharedWords.NOT_CONFIRMED), run.shown.run { listOf(text, bottom, run.words) })
        run.save()
        run.ask(EntryEvent.Replaced)
        assertEquals("the disk still fails", SharedWords.NOT_CONFIRMED, run.words)
        run.disk.folderSyncFails = false
        run.save()
        run.ask(EntryEvent.Replaced)
        assertTrue(run.isClosed)
        assertEquals(listOf(listOf(128.0), listOf(82.0)), active(today))
    }

    @Test
    fun aVeryHighReadingIsSavedAndShownOnItsRow() {
        run.open()
        run.sheet(BLOOD_PRESSURE)
        type("185", "125")
        assertNull(run.words)
        run.save()
        assertTrue(run.isClosed)
        assertEquals("185/125" to today, run.page(BLOOD_PRESSURE).row.latest?.run { value to day })
    }
}

/** The record with only the top number of a day's blood pressure. */
internal fun withoutDiastolic(record: String, day: String): String =
    changed(record, "measurements") { rows ->
        JsonArray(rows.jsonArray.filterNot { it.jsonObject["metricType"] == JsonPrimitive("diastolic_bp") && it.jsonObject.getValue("recordedAt").jsonPrimitive.content.startsWith(day) })
    }

/** The record with one field of one row changed, as another phone would leave it. */
internal fun rowChanged(record: String, id: String?, key: String, to: JsonPrimitive, table: String = "measurements"): String =
    changed(record, table) { rows -> JsonArray(rows.jsonArray.map { row -> if (row.jsonObject["id"] == JsonPrimitive(id)) JsonObject(row.jsonObject + (key to to)) else row }) }
