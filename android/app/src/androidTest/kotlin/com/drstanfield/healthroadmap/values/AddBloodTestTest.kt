package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import java.time.LocalDate
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val VITAMIN_D = "Vitamin D (25-OH)"

/** US-83 AC5. Add blood test, over the real engine, store and file. Made-up tests and values. */
class AddBloodTestTest {
    private val run = ValuesStage("add-blood-test")
    private val today = LocalDate.now().toString()

    @After
    fun leave() {
        run.stage.clear()
    }

    private fun active(test: String) = stored(run.text, test).filter { it.status == "active" }
    private fun listed() = runBlocking { run.store.opened() }.health.screen.myData.rows

    /** The sample's person with another sex and age, and no PSA of their own. */
    private fun person(sex: String, born: Int) = changed(changed(StoreStage.sample, "labValues", ::withoutPsa).let { changed(it, "measurements", ::withoutPsa) }, "profile") { JsonObject(it.jsonObject + ("sex" to JsonPrimitive(sex)) + ("birthYear" to JsonPrimitive(born))) }

    private fun withoutPsa(rows: JsonElement) = JsonArray(rows.jsonArray.filterNot { row -> listOf("metricName", "metricType").any { row.jsonObject[it] == JsonPrimitive("psa") } })

    @Test
    fun aCoreTestAndAHeldLabTestGoOnTheirOwnRows() {
        run.open()
        for ((name, test) in listOf("LDL cholesterol" to "ldl", "Ferritin" to "ferritin")) {
            val before = stored(run.text, test)
            run.find(name)
            assertNull(name, run.shown.shown.named)
            run.type("2.5")
            run.save()
            val added = stored(run.text, test).single { row -> before.none { it.id == row.id } }
            assertEquals(name, listOf(2.5, today, before.last().unit), added.run { listOf(value, day, unit) })
        }
    }

    @Test
    fun aKnownTestIsSavedInTheUnitPickedAndKeepsTheNumber() {
        run.open()
        run.find(VITAMIN_D, text = "vitamin d")
        assertEquals("nmol/L", run.shown.shown.unit)
        run.type("30")
        run.ask(ValueEvent.UnitNamed("ng/mL"))
        assertEquals("30" to "ng/mL", run.shown.run { text to shown.unit })
        run.save()
        assertTrue(run.isClosed)
        val row = listed().single { it.label == VITAMIN_D }
        // The engine files one unit for a known test: 30 ng/mL is 74.88 nmol/L.
        assertEquals("nmol/L" to "74.88", row.unit to row.latest?.value)
    }

    @Test
    fun aNewTestIsSavedInTheUnitTyped() {
        run.open()
        run.addNew("  Zeta marker ")
        run.type("7.5")
        assertFalse("no unit yet", run.shown.turn.canSave)
        run.ask(ValueEvent.UnitNamed("  "))
        assertFalse("spaces are no unit", run.shown.turn.canSave)
        run.ask(ValueEvent.UnitNamed(" zu/L "))
        assertEquals("7.5", run.shown.text)
        run.save()
        assertTrue(run.isClosed)
        val row = listed().single { it.label == "Zeta Marker" }
        assertEquals(listOf("lab", "zu/L", "7.5"), listOf(row.series, row.unit, row.latest?.value))
    }

    @Test
    fun aNameTheRecordHoldsInOtherCaseIsItsOwnRow() {
        run.open()
        run.addNew("Zeta marker")
        run.ask(ValueEvent.UnitNamed("zu/L"))
        run.type("7")
        run.save()
        val before = listed().map { it.label }
        for (typed in listOf("ZETA MARKER", "zeta", " Zeta Marker ")) {
            val found = run.search(typed)
            assertEquals(typed, listOf("Zeta Marker") to null, found.tests.map { it.name } to found.add)
        }
        run.find("Zeta Marker", text = "ZETA MARKER")
        run.type("8")
        run.day("2026-05-04")
        run.save()
        assertEquals("no second series", before, listed().map { it.label })
        assertEquals(listOf(7.0, 8.0), active("Zeta marker").map { it.value }.sorted())
    }

    /** Also when the test came to be held after the search listed it by name. */
    @Test
    fun aDayThatHoldsAValueIsReplacedOnlyWhenAsked() {
        run.open()
        val before = run.text
        val old = active("ferritin").single { it.day == "2026-10-28" }
        run.search("Ferritin")
        run.pick(BloodTestFound(null, "Ferritin", listOfNotNull(old.unit)))
        run.type("150")
        run.day("2026-10-28")
        run.save()
        assertTrue(run.shown.turn.entry is Entry.Occupied)
        run.ask(EntryEvent.Declined)
        assertEquals("150" to before, run.shown.text to run.text)
        run.save()
        run.ask(EntryEvent.Replaced)
        assertTrue(run.isClosed)
        val rows = stored(run.text, "ferritin").filter { it.day == "2026-10-28" }
        assertEquals("entered-in-error", rows.single { it.id == old.id }.status)
        assertEquals(listOf(150.0 to old.id), rows.filter { it.status == "active" }.map { it.value to it.corrects })
    }

    @Test
    fun psaIsListedOnlyWhenThePlanOffersIt() {
        for ((sex, born, offered) in listOf(Triple("male", 1965, true), Triple("female", 1965, false), Triple("male", 2000, false))) {
            run.open(person(sex, born))
            assertEquals("$sex $born", offered, "psa" in run.search("").tests.map { it.row })
            assertEquals("$sex $born", offered, "psa" in run.search("psa").tests.map { it.row })
        }
    }

    @Test
    fun aFullDiskKeepsTheDraft() {
        run.open()
        run.addNew("Zeta marker")
        run.ask(ValueEvent.UnitNamed("zu/L"))
        run.type("7")
        run.disk.isFull = true
        run.save()
        assertEquals(listOf("7", "zu/L", "Zeta marker", SharedWords.NOT_SAVED), run.shown.run { listOf(text, shown.unit, shown.row.label, run.words) })
        assertEquals(StoreStage.sample, run.text)
        run.disk.isFull = false
        run.save()
        assertTrue(run.isClosed)
        assertEquals(1, run.disk.recordsWritten)
    }

    @Test
    fun aDoubleTapOpensAndSavesOnce() {
        run.open()
        val test = run.search("vitamin d").tests.first { it.name == VITAMIN_D }
        onMain { repeat(2) { run.model.pick(test) } }
        run.rests()
        run.type("80")
        val revision = run.shown.turn.revision
        onMain { repeat(2) { run.model.send(ValuesEvent.Asked(EntryEvent.Continued(revision))) } }
        run.rests()
        assertTrue(run.isClosed)
        assertEquals(1, run.disk.recordsWritten)
    }

    @Test
    fun wordsTypedInAHurryListOnlyTheLast() {
        run.open()
        onMain {
            run.model.send(ValuesEvent.SearchOpened)
            for (text in listOf("f", "fe", "Zeta", "Zeta marker")) run.model.send(ValuesEvent.SearchTyped(text))
            // Nothing is answered yet, so nothing can be added.
            run.model.pick(BloodTestFound(null, "Zeta marker", emptyList()))
            assertTrue(run.model.state is Values.Searching)
        }
        run.rests()
        val found = (onMain { run.model.state } as Values.Searching).search.found
        assertEquals(emptyList<BloodTestFound>() to "Zeta marker", found.tests to found.add)
        run.pick(BloodTestFound(null, "Zeta", emptyList()))
        assertTrue("a name from before is not added", onMain { run.model.state } is Values.Searching)
    }

    @Test
    fun aNumberOutsideTheLimitsIsRefusedInTheEnginesWords() {
        run.open()
        run.find("HbA1c")
        run.type("999")
        assertFalse(run.words.isNullOrEmpty())
        assertFalse(run.shown.turn.canSave)
    }

    @Test
    fun anEraseClosesTheSearchTheSheetAndTheQuestion() {
        val steps = listOf<Pair<String, () -> Unit>>(
            "search" to { run.search("Zeta marker") },
            "sheet" to {
                run.addNew("Zeta marker")
                run.ask(ValueEvent.UnitNamed("zu/L"))
                run.type("7")
            },
            "question" to {
                run.find("Ferritin")
                run.type("150")
                run.day("2026-10-28")
                run.save()
                assertTrue(run.isAsking)
            },
        )
        for ((name, open) in steps) {
            run.open()
            open()
            val last = onMain { run.model.state }
            runBlocking { run.store.erases() }
            run.isDropped()
            val after = run.text
            onMain {
                run.model.send(ValuesEvent.Found(last.revision, null))
                for (late in listOf(EntryEvent.Saved(null), EntryEvent.Failed("No.", null), EntryEvent.Replaced, EntryEvent.Continued(last.revision))) run.model.send(ValuesEvent.Asked(late, last.revision))
            }
            assertTrue(name, run.isClosed)
            assertEquals(name, after, run.text)
            assertEquals("$name leaves no test behind", 0, listed().count { it.label == "Zeta Marker" })
        }
    }

    /** An erase closes a sheet whose save is still being judged. What that save says then is not the next sheet's. */
    @Test
    fun aSheetOpenedAfterAnEraseIsNotTouchedByTheSaveBefore() {
        val saves = mutableListOf<CompletableDeferred<Unit>>()
        run.open { sheet, editing ->
            if (!editing) CompletableDeferred<Unit>().also { saves += it }.await()
            run.store.values.judge(sheet, editing)
        }
        fun startSaving() = onMain { run.model.send(ValuesEvent.Asked(EntryEvent.Continued((run.model.state as Values.Open).sheet.turn.revision))) }
        run.find("Ferritin")
        run.type("150")
        startSaving()
        waitUntil("the first is saving") { saves.size == 1 }
        runBlocking { run.store.erases() }
        run.isDropped()
        run.addNew("Zeta marker")
        run.type("7")
        run.ask(ValueEvent.UnitNamed("zu/L"))
        startSaving()
        waitUntil("the second is saving") { saves.size == 2 }
        val before = onMain { run.model.state }
        onMain { saves[0].complete(Unit) }
        // Long enough for the first to be refused over the empty record.
        Thread.sleep(1_000)
        assertEquals(before, onMain { run.model.state })
        onMain { saves[1].complete(Unit) }
        run.rests()
        assertTrue(run.isClosed)
        assertEquals(listOf("Zeta Marker" to "7"), listed().filter { it.latest != null }.map { it.label to it.latest?.value })
    }
}
