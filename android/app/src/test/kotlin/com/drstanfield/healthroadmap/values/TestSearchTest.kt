package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.record.Seen
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Add blood test: the search, and the unit of a test the record does not hold yet. */
class TestSearchTest {
    private val today = LocalDate.of(2026, 10, 20)
    private val seen = Seen("erase", 3, "si", "nmol/L", emptyMap())
    private val held = Shown(MyDataRow("ferritin", "Ferritin", "µg/L", series = "lab"), null, seen)
    private fun named(name: String, units: List<String> = emptyList()) = Shown(MyDataRow("", name, ""), null, seen, named = NamedTest(units))
    private val row = BloodTestFound("lab:ferritin", "Ferritin", listOf("µg/L"))
    private fun nothing(add: String?) = BloodTestSearch(emptyList(), add)
    private fun search(text: String, revision: Int) = TestSearch(text, turn = Turn(revision))

    @Test
    fun aNewTestCountsOnlyForTheWordsAsTheyStand() {
        val answered = search("Zeta", 5).answered(5, nothing("Zeta"))
        val open = Values.Searching(answered)
        fun opens(state: Values, shown: Shown) = transition(state, ValuesEvent.Opened(shown, today)).first is Values.Open
        assertTrue(opens(open, named("Zeta")))
        assertFalse("another name", opens(open, named("Zet")))
        val typing = transition(open, ValuesEvent.SearchTyped("Zeta m")).first
        assertFalse("the words have changed", opens(typing, named("Zeta")))
        assertFalse("not answered yet", opens(typing, named("Zeta m")))
        assertFalse("no answer", opens(Values.Searching(answered.typed("Zeta m")!!.answered(6, null)), named("Zeta")))
        // A listed test is the one shown, whatever is typed since.
        assertTrue(opens(typing, held))
        assertTrue(opens(typing, named("Vitamin D", listOf("nmol/L", "ng/mL"))))
    }

    @Test
    fun aLateSearchAnswerIsDropped() {
        val typed = search("Zeta", 5).typed("Zeta m")!!
        assertEquals(typed, typed.answered(5, nothing("Zeta")))
        assertEquals("the same words ask nothing", null, typed.typed("Zeta m"))
        val listed = typed.answered(6, BloodTestSearch(listOf(row), null))
        assertEquals(listOf(row), listed.found.tests)
        assertEquals("a search that fails keeps the list", listed.found, listed.typed("Zeta")!!.answered(7, null).found)
    }

    @Test
    fun theUnitStartsAsTheFirstAndKeepsTheNumberWhenItChanges() {
        val shown = named("Vitamin D", listOf("nmol/L", "ng/mL"))
        val sheet = ValueSheet(shown, today, "85", turn = Turn(5, Entry.Judged(Verdict(null, true, "{}"))))
        assertEquals("nmol/L", sheet.shown.unit)
        val (next, effect) = sheet.on(ValueEvent.UnitNamed("ng/mL"))
        assertEquals(listOf("ng/mL", "85", Turn(6), EntryEffect.Judge), listOf(next.shown.unit, next.text, next.turn, effect))
        assertEquals(sheet to null, sheet.on(ValueEvent.UnitNamed("nmol/L")))
        val saving = sheet.copy(turn = Turn(6, Entry.Saving))
        assertEquals(saving to null, saving.on(ValueEvent.UnitNamed("ng/mL")))
        val own = ValueSheet(held, today, "85")
        assertEquals("a test on the record keeps its own", own to null, own.on(ValueEvent.UnitNamed("ng/mL")))
        assertEquals("", named("Zeta").unit)
    }
}
