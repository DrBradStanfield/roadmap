package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.MeasureRead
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
import org.junit.Assert.assertTrue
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

    private fun tapped(page: MeasureRead, to: String) = ValuesEvent.UnitTapped(Shown(page.row, null, page.seen), to)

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

        run.send(tapped(run.page("weight"), "si"))
        assertNull(onMain { (run.model.state as Values.Idle).words })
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
        run.send(tapped(run.page("lpa"), "nmol/L"))
        assertEquals("nmol/L", run.page("lpa").row.unit)
    }

    @Test
    fun aUnitThatCannotBeKeptSaysSo() {
        run.open()
        run.disk.choicesFail = true
        run.send(tapped(run.page("weight"), "conventional"))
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

    @Test
    fun aSheetWhoseLipoproteinAUnitChangedElsewhereIsRefused() {
        run.open()
        run.sheet("lpa")
        run.type("20")
        runBlocking { run.store.save(EngineEdit.LpaUnit("mg/dL"), run.shown.shown.seen) }
        val before = run.text
        run.save()
        assertEquals(listOf("nmol/L", "20"), listOf(run.shown.shown.unit, run.shown.text))
        assertEquals("Your Lp(a) unit changed while this was open, so this was not saved. Close this and enter the value again.", run.words)
        assertEquals(before, run.text)
    }

    @Test
    fun aLipoproteinAUnitChosenBeforeAnEraseIsNotWrittenAfterIt() {
        val erased = "Your record changed while this was open, so this was not saved. Close this and enter the value again."
        run.open()
        run.sheet("lpa")
        run.ask(ValueEvent.UnitTapped("mg/dL"))
        run.ask(ValueEvent.UnitTapped("mg/L"))
        assertEquals("a sheet can change it twice", listOf("mg/L", null), listOf(run.shown.shown.unit, run.words))
        val page = run.page("lpa")
        val old = run.shown.shown
        run.eraseElsewhere()
        run.ask(ValueEvent.UnitTapped("nmol/L"))
        run.isDropped()
        val after = run.text
        run.sheet(old)
        run.ask(ValueEvent.UnitTapped("nmol/L"))
        assertEquals(listOf(erased, "mg/L"), listOf(run.words, run.page("lpa").row.unit))
        run.ask(ValueEvent.UnitTapped("nmol/L"))
        assertEquals("and again", erased, run.words)
        run.send(ValuesEvent.Closed)
        run.send(tapped(page, "nmol/L"))
        assertEquals("the page", erased, onMain { (run.model.state as Values.Idle).words })
        assertEquals(after, run.text)
    }

    /** As on the iPhone once the box is left: more digits are no longer waited for. */
    @Test
    fun aNumberRefusedAtSaveIsOfferedTheOtherUnit() {
        run.open()
        run.sheet("creatinine")
        run.type("1")
        assertNull("more digits may come", run.words)
        run.save()
        assertEquals("conventional", (run.shown.turn.entry as Entry.Judged).answer?.offer?.unit)
        assertTrue("${run.words}", "10" in run.words.orEmpty())
        run.type("10")
        assertEquals("typing goes on", null to true, run.words to run.shown.turn.canSave)
        run.type("1")
        run.save()
        run.ask(ValueEvent.UnitTapped("conventional"))
        run.save()
        assertEquals(88.4, active("creatinine").single { it.day == today }.value, 0.1)
    }
}
