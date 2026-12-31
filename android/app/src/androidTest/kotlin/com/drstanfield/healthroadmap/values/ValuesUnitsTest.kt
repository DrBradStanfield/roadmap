package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** US-83 AC5. Which unit a typed number is read in. */
class ValuesUnitsTest {
    private val run = ValuesStage("values-units")
    private val today = LocalDate.now().toString()

    @After
    fun leave() {
        run.stage.clear()
    }

    private fun active(test: String) = stored(run.text, test).filter { it.status == "active" }

    @Test
    fun aNumberIsReadInTheUnitsShownInBothSystems() {
        run.open(changed(StoreStage.sample, "profile") { JsonObject(it.jsonObject + ("unitSystem" to JsonPrimitive("conventional"))) })
        run.sheet("weight")
        assertEquals("lbs", run.shown.shown.unit)
        run.type("180")
        run.save()
        assertEquals(81.65, active("weight").last().value, 0.01)
        run.sheet("ldl", correcting = "2026-10-28")
        assertEquals("93" to "mg/dL", run.shown.shown.run { now to unit })
        run.type("100")
        run.save()
        assertEquals(2.586, active("ldl").single { it.day == "2026-10-28" }.value, 0.01)

        run.send(ValuesEvent.UnitTapped(run.page("weight").row, "si"))
        assertEquals(Values.Idle(revision = onMain { (run.model.state as Values.Idle).revision }), onMain { run.model.state })
        run.sheet("weight", correcting = today)
        assertEquals("81.6" to "kg", run.shown.shown.run { now to unit })
        run.type("82")
        run.save()
        assertEquals("this phone's choice", 82.0, active("weight").last().value, 0.0)
    }

    @Test
    fun eitherDecimalMarkIsRead() {
        run.open()
        for ((typed, day) in listOf("80,25" to "2026-05-04", "80.25" to "2026-05-05")) {
            run.sheet("weight")
            run.type(typed)
            run.day(day)
            run.save()
            assertEquals(typed, 80.25, active("weight").single { it.day == day }.value, 0.0)
        }
    }

    @Test
    fun aNumberThatFitsTheOtherUnitCanChangeTheUnitAndKeepsItsDigits() {
        run.open()
        run.sheet("ldl", correcting = "2026-10-28")
        run.type("100")
        val offer = checkNotNull((run.shown.turn.entry as Entry.Judged).answer?.offer)
        assertEquals("conventional", offer.unit)
        run.ask(ValueEvent.UnitTapped(offer.unit))
        assertEquals(listOf("100", "mg/dL", "93"), run.shown.run { listOf(text, shown.unit, shown.now) })
        assertNull(run.words)
        assertEquals("a unit is not a value", StoreStage.sample, run.text)
        run.save()
        assertEquals(2.586, active("ldl").single { it.day == "2026-10-28" }.value, 0.01)
    }

    @Test
    fun lipoproteinAsUnitIsTheRecordsAndTheNumberIsReadInIt() {
        run.open()
        run.sheet("lpa")
        run.type("20")
        run.disk.isFull = true
        run.ask(ValueEvent.UnitTapped("mg/dL"))
        assertEquals(listOf("nmol/L", "20", SharedWords.NOT_SAVED), listOf(run.shown.shown.unit, run.shown.text, run.words))
        run.disk.isFull = false
        run.ask(ValueEvent.UnitTapped("mg/dL"))
        assertEquals(listOf("mg/dL", "20", null), listOf(run.shown.shown.unit, run.shown.text, run.words))
        run.save()
        assertEquals("kept in the unit the record holds", listOf(50.0 to "nmol/L"), active("lpa").filter { it.day == today }.map { it.value to it.unit })
        run.send(ValuesEvent.UnitTapped(run.page("lpa").row, "nmol/L"))
        assertEquals("nmol/L", run.page("lpa").row.unit)
    }

    @Test
    fun aUnitThatCannotBeKeptSaysSo() {
        run.open()
        run.disk.choicesFail = true
        run.send(ValuesEvent.UnitTapped(run.page("weight").row, "conventional"))
        assertEquals(SharedWords.NOT_SAVED, onMain { (run.model.state as Values.Idle).words })
        assertEquals("kg", run.page("weight").row.unit)
    }

    /** Another screen changed the units after this sheet opened. */
    @Test
    fun aSheetReadsItsNumberInTheUnitItStillShows() {
        run.open()
        run.sheet("weight")
        run.type("80")
        runBlocking { run.store.chooseUnits("weight", "conventional") }
        assertEquals("kg", run.shown.shown.unit)
        run.save()
        assertEquals(80.0, active("weight").last().value, 0.0)
    }
}
