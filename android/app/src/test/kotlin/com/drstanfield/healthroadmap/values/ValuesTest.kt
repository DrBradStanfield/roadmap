package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.RemovableValue
import com.drstanfield.healthroadmap.bridge.RemoveValueAnswer
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent.Answered
import com.drstanfield.healthroadmap.entry.EntryEvent.Continued
import com.drstanfield.healthroadmap.entry.EntryEvent.Declined
import com.drstanfield.healthroadmap.entry.EntryEvent.Failed
import com.drstanfield.healthroadmap.entry.EntryEvent.Replaced
import com.drstanfield.healthroadmap.entry.EntryEvent.Saved
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.Removal
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.values.ValueEvent.DayPicked
import com.drstanfield.healthroadmap.values.ValueEvent.TextChanged
import com.drstanfield.healthroadmap.values.ValueEvent.UnitLanded
import com.drstanfield.healthroadmap.values.ValueEvent.UnitTapped
import java.time.LocalDate
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Test

/** US-83 AC5. */
class ValuesTest {
    private val row = Json.decodeFromString<MyDataRow>("""{"metric":"weight","label":"Weight","unit":"kg","switchable":true}""")
    private val seen = Seen("erase", 3, "si", "nmol/L", mapOf("waist" to "conventional"))
    private val shown = Shown(row, null, seen)
    private val inPounds = Shown(row, null, seen)
    private val today = LocalDate.of(2026, 10, 20)
    private val before = today.minusDays(1)
    private val good = Verdict(null, true, """{"kind":"add","metric":"weight","value":80.25,"day":"2026-10-20"}""")
    private val correct = EngineEdit.Correct("row", 80.25)

    private val removal = Removal("weight", RemovableValue("row", listOf("row"), "Weight 80.25 kg"), RemoveValueAnswer.Offer(emptyList(), "", "", "", "", ""), seen)

    private val listed = BloodTestSearch(listOf(BloodTestFound("weight", "Eight", listOf("kg"))), null)

    private fun sheet(entry: Entry = Entry.Waiting(), revision: Int = 5, text: String = "80.25", day: LocalDate = today, over: Shown = shown) = ValueSheet(over, day, text, turn = Turn(revision, entry))

    /** US-83 AC8. */
    @Test
    fun anEraseClosesWhateverIsOpenAndNoLateAnswerOpensItAgain() {
        val closed = Values.Idle(revision = 5)
        val open = listOf(Values.Idle("No.", "weight", 5), Values.Removing(removal, 5), Values.Changing("weight", 5), Values.Searching(TestSearch(turn = Turn(5))), Values.Open(sheet()), Values.Open(sheet(Entry.Saving)), Values.Open(sheet(Entry.Occupied(correct))))
        for (state in open) assertEquals("$state", closed to null, transition(state, ValuesEvent.Erased))
        for (late in listOf(ValuesEvent.Asked(Answered(5, good)), ValuesEvent.Asked(Failed("No.", null, correct)), ValuesEvent.Asked(UnitLanded(shown, null)), ValuesEvent.Landed("No."), ValuesEvent.Found(5, null), ValuesEvent.SearchTyped("a"))) {
            assertEquals("$late", closed to null, transition(closed, late))
        }
    }

    @Test
    fun everySheetAnswersEveryEvent() {
        val events = listOf(
            TextChanged("81"), TextChanged("80.25"), DayPicked(before), UnitTapped("conventional"), UnitLanded(inPounds, null), UnitLanded(shown, "No."),
            Answered(5, good), Answered(4, good), Continued(5), Continued(4), Replaced, Declined, Failed("No.", null), Failed("No.", null, correct),
        )
        fun open(entry: Entry) = sheet(entry).let { from ->
            events.map {
                when (it) {
                    TextChanged("81") -> sheet(revision = 6, text = "81").copy(at = Place.TOP_TYPED) to EntryEffect.Judge
                    is DayPicked -> sheet(revision = 6, day = before) to EntryEffect.Judge
                    is UnitTapped -> sheet(Entry.Saving, 6) to EntryEffect.SwitchUnits("conventional")
                    Answered(5, good) -> if (entry is Entry.Waiting) sheet(Entry.Judged(good)) to null else from to null
                    Continued(5) -> if (entry is Entry.Judged) sheet(Entry.Saving, 6) to EntryEffect.SaveAnswer else from to null
                    else -> from to null
                }
            }
        }
        val saving = sheet(Entry.Saving)
        val occupied = sheet(Entry.Occupied(correct))
        val table = mapOf(
            sheet() to open(Entry.Waiting()),
            sheet(Entry.Judged(good)) to open(Entry.Judged(good)),
            saving to events.map {
                when (it) {
                    is UnitLanded -> sheet(Entry.Waiting(it.words), 6, over = it.shown) to EntryEffect.Judge
                    is Failed -> if (it.replace == null) sheet(Entry.Waiting("No."), 6) to EntryEffect.Judge else occupied to null
                    else -> saving to null
                }
            },
            occupied to events.map {
                when (it) {
                    Replaced -> sheet(Entry.Saving, 6) to EntryEffect.Replace(correct)
                    Declined -> sheet(revision = 6) to EntryEffect.Judge
                    else -> occupied to null
                }
            },
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("${state.turn.entry::class.simpleName} on ${event::class.simpleName}", next, state.on(event)) }
    }

    @Test
    fun everyStateAnswersEveryEvent() {
        val events = listOf(
            ValuesEvent.Opened(shown, today), ValuesEvent.Closed, ValuesEvent.UnitTapped(shown, "conventional"), ValuesEvent.Landed("No."),
            ValuesEvent.WordsRead, ValuesEvent.Asked(Saved(null)), ValuesEvent.Asked(Answered(5, good)), ValuesEvent.Asked(Failed("No.", null)),
            ValuesEvent.RemoveTapped(removal), ValuesEvent.Confirmed, ValuesEvent.SearchOpened, ValuesEvent.SearchTyped("a"), ValuesEvent.Found(5, listed),
        )
        val search = TestSearch(turn = Turn(5))
        val fresh = sheet(revision = 6, text = "")
        val idle = Values.Idle("Last.", "waist", 5)
        val changing = Values.Changing("weight", 5)
        val open = Values.Open(sheet())
        val saving = Values.Open(sheet(Entry.Saving))
        val asking = Values.Open(sheet(Entry.Occupied(correct)))
        val closed = Values.Idle(revision = 5)
        val removing = Values.Removing(removal, 5)
        val table = mapOf(
            idle to listOf(
                Values.Open(fresh) to ValuesEffect.Ask(EntryEffect.Judge, fresh), idle to null, changing to ValuesEffect.SwitchUnits(shown, "conventional"),
                idle to null, closed to null, idle to null, idle to null, idle to null, removing to null, idle to null,
                TestSearch(turn = Turn(6)).let { Values.Searching(it) to ValuesEffect.Search(it) }, idle to null, idle to null,
            ),
            Values.Searching(search) to events.map {
                when (it) {
                    is ValuesEvent.Opened -> Values.Open(fresh) to ValuesEffect.Ask(EntryEffect.Judge, fresh)
                    ValuesEvent.Closed -> closed to null
                    is ValuesEvent.SearchTyped -> TestSearch("a", turn = Turn(6)).let { Values.Searching(it) to ValuesEffect.Search(it) }
                    is ValuesEvent.Found -> Values.Searching(TestSearch("", listed, Turn(5, Entry.Judged(Verdict(null, true, null))))) to null
                    else -> Values.Searching(search) to null
                }
            },
            removing to events.map {
                when (it) {
                    ValuesEvent.Confirmed -> changing to ValuesEffect.Remove(removal)
                    ValuesEvent.Closed -> closed to null
                    else -> removing to null
                }
            },
            changing to events.map { if (it is ValuesEvent.Landed) Values.Idle("No.", "weight", 5) to null else changing to null },
            open to events.map {
                when (it) {
                    ValuesEvent.Closed -> closed to null
                    events[6] -> Values.Open(sheet(Entry.Judged(good))) to null
                    else -> open to null
                }
            },
            saving to events.map {
                when (it) {
                    events[5] -> closed to null
                    events[7] -> sheet(Entry.Waiting("No."), 6).let { back -> Values.Open(back) to ValuesEffect.Ask(EntryEffect.Judge, back) }
                    else -> saving to null
                }
            },
            asking to events.map { if (it == ValuesEvent.Closed) closed to null else asking to null },
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("${state::class.simpleName} on ${event::class.simpleName}", next, transition(state, event)) }
    }

    @Test
    fun aLateAnswerForAClosedSheetNeverFitsTheNext() {
        var state: Values = Values.Idle()
        fun send(event: ValuesEvent) = transition(state, event).also { state = it.first }.second
        send(ValuesEvent.Opened(shown, today))
        send(ValuesEvent.Asked(TextChanged("80.25")))
        val asked = (state as Values.Open).sheet.turn.revision
        send(ValuesEvent.Closed)
        send(ValuesEvent.Opened(shown, today))
        while ((state as Values.Open).sheet.turn.revision < asked) send(ValuesEvent.Asked(TextChanged("8${(state as Values.Open).sheet.turn.revision}")))
        send(ValuesEvent.Asked(Answered(asked, good)))
        assertFalse((state as Values.Open).sheet.turn.canSave)
    }

    /** One erase can close a sheet mid-save and another open before that save answers. */
    @Test
    fun whatASaveSaysIsOnlyForItsOwnSheet() {
        val saving = Values.Open(sheet(Entry.Saving))
        for (late in listOf(Saved(null), Failed("No.", null), Failed("No.", null, correct), UnitLanded(inPounds, null))) {
            assertEquals("$late", saving to null, transition(saving, ValuesEvent.Asked(late, of = 4)))
        }
        assertEquals(Values.Idle(revision = 5) to null, transition(saving, ValuesEvent.Asked(Saved(null), of = 5)))
    }

    @Test
    fun aNewUnitKeepsTheEraseTheSheetOpenedOver() {
        val now = seen.inUnitsOf(Seen("another", 9, "conventional", "mg/L", emptyMap()))
        assertEquals(listOf("erase", 3L, "conventional", "mg/L", emptyMap<String, String>()), now.run { listOf(erase, epoch, units, lpaUnit, choices) })
    }

    @Test
    fun aLabResultKeepsItsOwnUnit() {
        val value = MetricHistoryRow(id = "a", value = "14", day = "2026-10-20", status = "active", unit = "ng/mL", current = true, correction = false)
        assertEquals("ng/mL", Shown(row, value, seen).unit)
        assertEquals("kg", Shown(row, null, seen).unit)
    }

    @Test
    fun theUnitMenuIsTheTestsOwn() {
        val lpaUnits = listOf("nmol/L", "mg/dL", "mg/L")
        fun menu(json: String) = unitMenu(Json.decodeFromString(json), seen, lpaUnits)?.let { it.names.keys.toList() to it.chosen }
        assertEquals(listOf("si", "conventional") to "si", menu("""{"metric":"weight","label":"","unit":"kg","switchable":true}"""))
        assertEquals("this phone's own choice", listOf("si", "conventional") to "conventional", menu("""{"metric":"waist","label":"","unit":"in","switchable":true}"""))
        assertEquals(lpaUnits to "nmol/L", menu("""{"metric":"lpa","label":"","unit":"nmol/L"}"""))
        assertEquals(null, menu("""{"metric":"lpa","label":"","unit":"g/L","series":"lab"}"""))
        assertEquals(null, menu("""{"metric":"psa","label":"","unit":"ng/mL"}"""))
    }

    @Test
    fun nothingPrintsWhatIsTyped() {
        val open = Values.Open(sheet(Entry.Occupied(correct)))
        val things = listOf(
            open, ValuesEvent.Asked(TextChanged("80.25")), ValuesEvent.Asked(DayPicked(today)), ValuesEvent.Opened(shown, today),
            ValuesEffect.Ask(EntryEffect.Replace(correct), open.sheet), ValuesEvent.UnitTapped(shown, "si"), ValuesEffect.SwitchUnits(shown, "si"),
            Values.Changing("weight", 5), Values.Idle("No.", "weight", 5),
            Values.Searching(TestSearch("eight", listed, Turn(5))), ValuesEvent.SearchTyped("eight"), ValuesEvent.Found(5, listed), ValuesEffect.Search(TestSearch("eight", listed, Turn(5))), ValueEvent.UnitNamed("eight"),
            Values.Removing(removal, 5), ValuesEvent.RemoveTapped(removal), ValuesEffect.Remove(removal), removal,
        )
        for (thing in things) for (part in listOf("80", "2026", "eight")) assertFalse("$thing", part in thing.toString().replace(Regex("@[0-9a-f]+"), ""))
        assertSame(shown, open.sheet.shown)
    }
}
