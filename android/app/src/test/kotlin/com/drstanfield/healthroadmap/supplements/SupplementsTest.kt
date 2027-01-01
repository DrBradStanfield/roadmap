package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.SupplementChoice
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.SupplementListRow
import com.drstanfield.healthroadmap.bridge.SupplementSaved
import com.drstanfield.healthroadmap.bridge.SupplementSearchOption
import com.drstanfield.healthroadmap.bridge.SupplementsView
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Line
import com.drstanfield.healthroadmap.health.Part
import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.Asked
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.Closed
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.Confirmed
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.Erased
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.Landed
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.PageOpened
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.StopTapped
import com.drstanfield.healthroadmap.supplements.SupplementsEvent.Tapped
import com.drstanfield.healthroadmap.ui.ProductControls
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. What a person does with a supplement, one state at a time, and the edit each change makes of the record as it stands. */
class SupplementsTest {
    private val seen = OpenRecord("{}", emptyHealth(), emptyMap()).seen
    private val creatine = SupplementEntry("creatine", "Brand X", 3.125, "scoops", "2026-01-01")
    private val zinc = SupplementChoice("zinc", "Zinc", false, null, "mg")
    private val tap = Tap(SupplementChange.Tick("creatine"), seen)
    private val laterTap = Tap(tap.change, seen)
    private val taken = Opened.Taken(creatine, "Creatine", null, null, listOf("g", "mg"), seen)
    private val reopened = Opened.Taken(creatine, "Creatine", null, null, listOf("g", "mg"), seen)
    private val yes = Verdict(null, true, null)
    private val zincRow = SupplementSearchOption("choice", "zinc", "Zinc")
    private val typedRow = SupplementSearchOption("custom", null, "Zi")

    private val idle = Supplements.Idle()
    private val saving = Supplements.Saving(tap)
    private val sheet = SupplementPage.Sheet(taken)
    private val open = Supplements.Open(sheet)
    private val judged = Supplements.Open(sheet.copy(turn = Turn(0, Entry.Judged(yes))))
    private val savingSheet = sheet.copy(turn = Turn(1, Entry.Saving))
    private val busy = Supplements.Open(savingSheet)
    private val stopping = Supplements.Stopping(sheet)
    private val search = SupplementPage.Search(Opened.Search(listOf(zinc), listOf("Creatine"), seen))
    private val listed = search.copy(text = "Zi", found = listOf(zincRow, typedRow), turn = Turn(1, Entry.Judged(yes)))
    private val adding = listed.copy(chosen = typedRow, turn = Turn(2, Entry.Saving))

    @Serializable
    private class Link(val url: String, val ios: Boolean, val android: Boolean, val web: Boolean)

    @Test
    fun productLinksMatchTheSharedPhoneCases() {
        fun fixture(name: String) = checkNotNull(javaClass.getResource("/$name.json")).readText()
        val controls = Json.decodeFromString<ProductControls>(fixture("product-controls"))
        val links = Json.decodeFromString<List<Link>>(fixture("product-link-cases"))
        assertTrue(links.isNotEmpty())
        for (link in links) assertEquals(link.url, link.android, controls.allows(link.url))
    }

    @Test
    fun aNameIsSentOnceOnlyWhenChanged() {
        val draft = Brand.Editing("b")
        val pending = Brand.Saving("b")
        val opening = Brand.Opening(pending)
        val refused = Brand.Editing("b", "No.")
        val failed = Brand.Event.Failed("No.")
        val rows = listOf(
            Triple(Brand.Reading, Brand.Event.Leave, Brand.Reading to null),
            Triple(Brand.Reading, Brand.Event.Typed("b"), draft to null),
            Triple(draft, Brand.Event.Typed(""), Brand.Editing("") to null),
            Triple(draft, Brand.Event.Leave, pending to Brand.Effect.Save),
            Triple(pending, Brand.Event.Leave, pending to null),
            Triple(pending, Brand.Event.Typed("c"), pending to null),
            Triple(pending, failed, refused to null),
            Triple(refused, Brand.Event.Read, draft to null),
            Triple(pending, Brand.Event.Saved, Brand.Reading to null),
            Triple(draft, Brand.Event.Dose, opening to Brand.Effect.Save),
            Triple(pending, Brand.Event.Dose, opening to null),
            Triple(opening, Brand.Event.Leave, opening to null),
            Triple(opening, failed, refused to null),
            Triple(opening, Brand.Event.Saved, Brand.Reading to Brand.Effect.Open),
            Triple(Brand.Reading, Brand.Event.Dose, Brand.Reading to Brand.Effect.Open),
            Triple(Brand.Editing("a"), Brand.Event.Leave, Brand.Reading to null),
            Triple(Brand.Editing(""), Brand.Event.Leave, Brand.Saving("") to Brand.Effect.Save),
        )
        for ((state, event, expected) in rows) assertEquals(expected, state.transition(event, "a"))
    }

    @Test
    fun everyStateAnswersWhatCanReachIt() {
        val typed = SupplementEvent.DraftChanged(sheet.draft.copy(dose = "5"))
        val table = listOf(
            Triple(idle, Tapped(tap), saving to SupplementsEffect.Save(tap)),
            Triple(idle, PageOpened(sheet), open to SupplementsEffect.Ask(EntryEffect.Judge, sheet)),
            Triple(Supplements.Idle("No."), Closed, idle to null),
            Triple(idle, Landed(tap, "No."), idle to null),
            Triple(idle, Asked(taken, EntryEvent.Saved(null)), idle to null),
            Triple(idle, Asked(taken, EntryEvent.Answered(0, yes)), idle to null),
            Triple(saving, Tapped(laterTap), saving to null),
            Triple(saving, PageOpened(sheet), saving to null),
            Triple(saving, Landed(laterTap, null), saving to null),
            Triple(saving, Landed(tap, null), idle to null),
            Triple(saving, Landed(tap, "No."), Supplements.Idle("No.") to null),
            Triple(open, Closed, idle to null),
            Triple(open, Tapped(tap), open to null),
            Triple(open, StopTapped, stopping to null),
            Triple(open, Asked(reopened, typed), open to null),
            Triple(open, Asked(taken, EntryEvent.Saved(null)), open to null),
            Triple(open, Asked(taken, EntryEvent.Answered(1, yes)), open to null),
            Triple(open, Asked(taken, EntryEvent.Answered(0, yes)), judged to null),
            Triple(open, Asked(taken, EntryEvent.Continued(0)), open to null),
            Triple(judged, Asked(taken, EntryEvent.Continued(0)), busy to SupplementsEffect.Ask(EntryEffect.SaveAnswer, savingSheet)),
            Triple(judged, Asked(reopened, EntryEvent.Continued(0)), judged to null),
            Triple(busy, Asked(taken, EntryEvent.Continued(0)), busy to null),
            Triple(busy, Asked(taken, typed), busy to null),
            Triple(busy, Closed, busy to null),
            Triple(busy, StopTapped, busy to null),
            Triple(busy, Asked(taken, EntryEvent.Saved(null)), idle to null),
            Triple(stopping, Closed, open to SupplementsEffect.Ask(EntryEffect.Judge, sheet)),
            Triple(stopping, Confirmed, busy to SupplementsEffect.Stop(taken)),
            Triple(open, Confirmed, open to null),
            Triple(Supplements.Open(search), StopTapped, Supplements.Open(search) to null),
            Triple(Supplements.Open(listed), Asked(search.opened, SupplementEvent.Chosen(typedRow)), Supplements.Open(adding) to SupplementsEffect.Ask(EntryEffect.SaveAnswer, adding)),
            Triple(Supplements.Open(adding), Asked(search.opened, SupplementEvent.Chosen(zincRow)), Supplements.Open(adding) to null),
        )
        for ((index, row) in table.withIndex()) {
            val (state, event, next) = row
            assertEquals("row $index, ${state::class.simpleName} on ${event::class.simpleName}", next, transition(state, event))
        }
        for (state in listOf(Supplements.Idle("No."), saving, open, busy, stopping, Supplements.Open(adding))) assertEquals(idle to null, transition(state, Erased))
    }

    @Test
    fun aRefusedSaveKeepsWhatIsTyped() {
        val draft = SupplementDraft("Brand Y", "7", null)
        val (next, effect) = transition(Supplements.Open(savingSheet.copy(draft = draft)), Asked(taken, EntryEvent.Failed("No.", null)))
        val page = (next as Supplements.Open).page as SupplementPage.Sheet
        assertEquals(listOf(draft, "No.", false), listOf(page.draft, page.turn.words, page.turn.busy))
        assertEquals(SupplementsEffect.Ask(EntryEffect.Judge, page), effect)
    }

    /** A name found for other text could add a supplement the person did not type. */
    @Test
    fun onlyWhatIsListedForTheTextAsItStandsCanBeAdded() {
        val (typed, effect) = listed.on(SupplementEvent.TextChanged("Zin"))
        assertEquals(EntryEffect.Judge, effect)
        assertEquals(typed to null, typed.on(SupplementEvent.Chosen(typedRow)))
        assertEquals("the answer for the text before", typed to null, typed.on(SupplementEvent.Found(1, listOf(typedRow))))
        val (found, _) = typed.on(SupplementEvent.Found(2, listOf(zincRow)))
        assertEquals("no longer listed", found to null, found.on(SupplementEvent.Chosen(typedRow)))
        assertEquals(EntryEffect.SaveAnswer, found.on(SupplementEvent.Chosen(zincRow)).second)
        val (unknown, _) = typed.on(SupplementEvent.Found(2, null))
        assertEquals("the engine could not say", Entry.Judged(null), unknown.turn.entry)
    }

    @Test
    fun theSheetOpensOnWhatIsSaved() {
        assertEquals(SupplementDraft("Brand X", "3.125", "scoops"), taken.start())
        assertEquals("its own name is no brand", SupplementDraft("", "30", null), Opened.Taken(creatine.copy(name = "Creatine", dose = 30.0, unit = null), "Creatine", null, null, emptyList(), seen).start())
        assertEquals("one with no Which one?", "", Opened.Taken(creatine, null, null, null, emptyList(), seen).start().name)
        assertEquals("the unlisted unit stays, first", listOf(null, "scoops", "g", "mg"), taken.units("Not set").keys.toList())
        assertEquals(listOf(null, "g", "mg"), Opened.Taken(creatine.copy(unit = "mg"), null, null, null, listOf("g", "mg"), seen).units("Not set").keys.sortedBy { listOf(null, "g", "mg").indexOf(it) })
    }

    private fun health(active: List<SupplementEntry> = emptyList(), stopped: List<SupplementEntry> = emptyList(), tick: SupplementSaved? = null): Health {
        val screen = emptyHealth().screen
        val row = SupplementListRow("creatine", "Creatine", "Creatine", dose = true, ticked = tick == null)
        val line = Line(Content.Supplement(row, null, null, null, tick, null), null, Part.WHOLE)
        return Health(screen.copy(myData = screen.myData.copy(supplements = SupplementsView(active, stopped, listOf(zinc), listOf("g")))), listOf(line))
    }

    private fun edit(name: String, dose: Double?, unit: String?, status: String = "active", key: String = "creatine") = EngineEdit.Supplement(key, name, dose, unit, status)

    @Test
    fun eachChangeIsWorkedOutFromTheRecordAsItStands() {
        val now = health(listOf(creatine))
        val before = health(stopped = listOf(creatine), tick = SupplementSaved("creatine", "Brand X", 3.125, "scoops"))
        val kept = edit("Brand X", 3.125, "scoops")
        val rows = listOf(
            Triple(SupplementChange.Tick("creatine"), before, kept),
            Triple(SupplementChange.Tick("creatine"), now, null),
            Triple(SupplementChange.Stop("creatine"), now, kept.copy(status = "stopped")),
            Triple(SupplementChange.Stop("creatine"), before, null),
            Triple(SupplementChange.TakeAgain("creatine"), before, kept),
            Triple(SupplementChange.TakeAgain("creatine"), now, null),
            Triple(SupplementChange.Add(zincRow), now, edit("Zinc", null, "mg", key = "zinc")),
            Triple(SupplementChange.Add(SupplementSearchOption("choice", "creatine", "Creatine")), now, null),
            Triple(SupplementChange.Add(typedRow), now, EngineEdit.CustomSupplement("Zi")),
            Triple(SupplementChange.Amend("creatine", "Brand Y", null), now, edit("Brand Y", 3.125, "scoops")),
            Triple(SupplementChange.Amend("creatine", null, Dosed(5.0, "g")), now, edit("Brand X", 5.0, "g")),
            Triple(SupplementChange.Amend("creatine", null, Dosed(null, null)), now, edit("Brand X", null, null)),
            Triple(SupplementChange.Amend("creatine", null, null), now, null),
            Triple(SupplementChange.Amend("creatine", "Brand X", Dosed(3.125, "scoops")), now, null),
        )
        for ((index, row) in rows.withIndex()) assertEquals("row $index", Result.success(row.third), row.first.editOf(row.second))
        for (gone in listOf(SupplementChange.Amend("creatine", null, Dosed(5.0, "g")), SupplementChange.TakeAgain("zinc"), SupplementChange.Tick("zinc"), SupplementChange.Add(SupplementSearchOption("choice", "gone", "Gone")))) {
            assertTrue("$gone", gone.editOf(before).isFailure)
        }
    }

    @Test
    fun nothingPrintsASupplement() {
        val draft = SupplementEvent.DraftChanged(sheet.draft)
        val things = listOf(tap, tap.change, saving, open, stopping, sheet, search, listed, sheet.draft, taken, draft, Tapped(tap), Landed(tap, "No Brand X"), PageOpened(sheet), Asked(taken, draft), SupplementEvent.Chosen(zincRow),
            SupplementEvent.Found(1, listOf(zincRow)), SupplementEvent.TextChanged("Zi"), SupplementChange.Stop("creatine"), SupplementChange.TakeAgain("creatine"), SupplementChange.Add(zincRow), SupplementChange.Amend("creatine", "Brand X", Dosed(3.125, "scoops")),
            Dosed(3.125, "scoops"), SupplementsEffect.Save(tap), SupplementsEffect.Stop(taken), SupplementsEffect.Ask(EntryEffect.Judge, listed))
        for (thing in things) assertFalse("$thing", listOf("creatine", "Brand", "Zi", "zinc", "3.125", "scoops").any { it in "$thing" })
    }
}
