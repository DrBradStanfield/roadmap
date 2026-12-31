package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.record.opened
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5, US-04 AC12. A value removed as a mistake, on the made-up record. */
class RemovalTest {
    private val run = ValuesStage("removal")
    private val changedWords = "Not saved: your record changed since you asked."

    @After
    fun leave() {
        run.stage.clear()
    }

    /** A test's only value leaves My health with it, and its page still lists it. */
    private fun history(row: MyDataRow) = runBlocking { checkNotNull(run.store.reader(run.store.opened()).measure(row)).history.rows }

    private fun ask(metric: String, day: String) = run.send(run.remove(metric, day))
    private fun confirm() = run.send(ValuesEvent.Confirmed)
    private val said get() = (run.model.state as Values.Idle).words
    private fun day(metric: String) = run.page(metric).history.rows.first { it.status == "active" }.day
    private fun parts(metric: String) = if (metric == BLOOD_PRESSURE) listOf("systolic_bp", "diastolic_bp") else listOf(metric)
    private fun rows(metric: String) = parts(metric).flatMap { stored(run.text, it) }

    @Test
    fun aValueStaysInTheRecordAsAMistakeAndNothingElseChanges() {
        for (metric in listOf("weight", "ldl", "ferritin", BLOOD_PRESSURE)) {
            run.open()
            val day = day(metric)
            val before = rows(metric)
            val page = run.page(metric)
            ask(metric, day)
            assertEquals("$metric is only asked about", StoreStage.sample, run.text)
            confirm()
            assertEquals(metric, null, said)
            val after = rows(metric)
            assertEquals(metric, before.map { it.id to it.value }, after.map { it.id to it.value })
            val gone = before.zip(after).filter { (old, new) -> old.status != new.status }
            assertEquals("$metric, both numbers of a blood pressure", parts(metric).size, gone.size)
            for ((old, new) in gone) assertEquals(metric, listOf(day, "active", "entered-in-error"), listOf(old.day, old.status, new.status))
            assertEquals(metric, 1, run.disk.recordsWritten)
            assertTrue(metric, history(page.row).any { it.day == day && it.status == "entered-in-error" })
        }
    }

    @Test
    fun aDayWithOneNumberLosesThatOne() {
        run.open()
        val day = day(BLOOD_PRESSURE)
        run.open(withoutDiastolic(run.text, day))
        ask(BLOOD_PRESSURE, day)
        confirm()
        assertEquals(null, said)
        assertEquals(listOf("entered-in-error"), rows(BLOOD_PRESSURE).filter { it.day == day }.map { it.status })
    }

    @Test
    fun keepingTheValueWritesNothing() {
        run.open()
        ask("weight", day("weight"))
        run.send(ValuesEvent.Closed)
        confirm()
        assertEquals(StoreStage.sample, run.text)
    }

    @Test
    fun aValueThatChangedSinceIsNotRemoved() {
        for (metric in listOf("weight", BLOOD_PRESSURE)) {
            run.open()
            val day = day(metric)
            val id = stored(run.text, parts(metric).last()).single { it.day == day && it.status == "active" }.id
            ask(metric, day)
            run.changeElsewhere { rowChanged(it, id, "status", JsonPrimitive("entered-in-error")) }
            confirm()
            assertEquals(metric, changedWords, said)
            assertEquals("$metric, only the other phone's change", rowChanged(StoreStage.sample, id, "status", JsonPrimitive("entered-in-error")), run.text)
        }
    }

    /** Either an erase since, or a record with another erase identity at the same count. */
    @Test
    fun aValueOfAnErasedRecordIsNotRemoved() {
        val identity = { record: String -> changed(record, "meta") { JsonObject(it.jsonObject + ("erasedAt" to JsonPrimitive("2026-12-01T00:00:00.000Z"))) } }
        run.open()
        val first = run.remove("weight", day("weight"))
        ask("weight", day("weight"))
        run.eraseElsewhere()
        confirm()
        run.isDropped()
        run.send(first)
        confirm()
        assertEquals(changedWords, said)
        assertEquals(stored(StoreStage.sample, "weight").count { it.status == "active" }, rows("weight").count { it.status == "active" })

        run.open()
        val old = run.remove("weight", day("weight")).removal
        run.open(identity(run.text))
        run.send(ValuesEvent.RemoveTapped(old))
        val before = run.text
        assertNotEquals(old.seen.erase, run.page("weight").seen.erase)
        confirm()
        assertEquals(changedWords, said)
        assertEquals(before, run.text)
    }

    @Test
    fun aFailedRemovalSaysSoAndCanBeTriedAgain() {
        run.open()
        val day = day("weight")
        ask("weight", day)
        run.disk.isFull = true
        confirm()
        assertEquals(SharedWords.NOT_SAVED, said)
        assertEquals("weight", (run.model.state as Values.Idle).row)
        assertEquals(StoreStage.sample, run.text)
        run.disk.isFull = false
        run.send(ValuesEvent.WordsRead)
        ask("weight", day)
        confirm()
        assertEquals(null, said)
        assertEquals(1, run.disk.recordsWritten)
    }

    /** The value is a mistake in the record already, so asked again the engine says the record changed. */
    @Test
    fun aRemovalThatIsNotConfirmedSaysSoAndRemovesNothingMore() {
        run.open()
        val asked = run.remove("weight", day("weight"))
        run.send(asked)
        run.disk.folderSyncFails = true
        confirm()
        assertEquals(SharedWords.NOT_CONFIRMED, said)
        run.disk.folderSyncFails = false
        val after = run.text
        run.send(ValuesEvent.WordsRead)
        run.send(asked)
        confirm()
        assertEquals(changedWords to after, said to run.text)
    }

    @Test
    fun aSecondTapRemovesNothingMore() {
        run.open()
        ask("weight", day("weight"))
        onMain { repeat(2) { run.model.send(ValuesEvent.Confirmed) } }
        run.rests()
        assertEquals(1, run.disk.recordsWritten)
        assertEquals(1, StoreStage.sample.let { before -> stored(before, "weight").count { it.status == "active" } } - rows("weight").count { it.status == "active" })
    }
}
