package com.drstanfield.healthroadmap.entry

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.entry.EntryEvent.Answered
import com.drstanfield.healthroadmap.entry.EntryEvent.Continued
import com.drstanfield.healthroadmap.entry.EntryEvent.Declined
import com.drstanfield.healthroadmap.entry.EntryEvent.Failed
import com.drstanfield.healthroadmap.entry.EntryEvent.Replaced
import com.drstanfield.healthroadmap.entry.EntryEvent.Saved
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** US-83 AC5. The one path every typed answer takes to the record. */
class TurnTest {
    private val good = Verdict(null, true, """{"kind":"add","metric":"weight","value":80.25,"day":"2026-10-20"}""")
    private val bad = Verdict("Max 300 kg", false, null)
    private val correct = EngineEdit.Correct("row", 80.25)
    private val waiting = Turn(5)
    private val judged = Turn(5, Entry.Judged(good))
    private val refused = Turn(5, Entry.Judged(bad))
    private val unanswered = Turn(5, Entry.Judged(null))
    private val saving = Turn(5, Entry.Saving)
    private val occupied = Turn(5, Entry.Occupied(correct))
    private val events = listOf(Answered(5, good), Answered(4, good), Continued(5), Continued(4), Replaced, Declined, Saved(null), Failed("No.", null), Failed("No.", null, correct))

    @Test
    fun everyEntryAnswersEveryEvent() {
        fun stays(turn: Turn, vararg moves: Pair<EntryEvent, Pair<Turn, EntryEffect?>>) = events.map { event -> moves.toMap()[event] ?: (turn to null) }
        val table = mapOf(
            waiting to stays(waiting, events[0] to (judged to null)),
            judged to stays(judged, events[2] to (Turn(6, Entry.Saving) to EntryEffect.SaveAnswer)),
            refused to stays(refused),
            unanswered to stays(unanswered),
            saving to stays(saving, events[7] to (Turn(6, Entry.Waiting("No.")) to EntryEffect.Judge), events[8] to (occupied to null)),
            occupied to stays(occupied, Replaced to (Turn(6, Entry.Saving) to EntryEffect.Replace(correct)), Declined to (Turn(6) to EntryEffect.Judge)),
        )
        for ((turn, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("${turn.entry::class.simpleName} on $event", next, turn.on(event)) }
    }

    @Test
    fun nothingPrintsTheNumber() {
        for (thing in listOf(judged, occupied, good, Answered(5, good), Failed("No.", null, correct), EntryEffect.Replace(correct))) assertFalse("$thing", "80" in thing.toString())
    }
}
