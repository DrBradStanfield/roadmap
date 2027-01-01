package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.record.StoreEvent.CannotOpen
import com.drstanfield.healthroadmap.record.StoreEvent.CreateBegan
import com.drstanfield.healthroadmap.record.StoreEvent.Erased
import com.drstanfield.healthroadmap.record.StoreEvent.FoundNone
import com.drstanfield.healthroadmap.record.StoreEvent.Landed
import com.drstanfield.healthroadmap.record.StoreEvent.RetryBegan
import com.drstanfield.healthroadmap.record.StoreEvent.SaveBegan
import com.drstanfield.healthroadmap.record.StoreState.Closed
import com.drstanfield.healthroadmap.record.StoreState.NoRecord
import com.drstanfield.healthroadmap.record.StoreState.Opening
import com.drstanfield.healthroadmap.record.StoreState.Ready
import com.drstanfield.healthroadmap.record.StoreState.Saving
import com.drstanfield.healthroadmap.record.StoreState.Why
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class StoreStateTest {
    private val old = OpenRecord("old record", emptyHealth(), emptyMap())
    private val new = OpenRecord("new record", emptyHealth(), emptyMap())
    private val damaged = Closed(Why.Damaged)
    private val unloaded = Closed(Why.DidNotLoad)
    private val newer = Closed(Why.Newer, "Update the app.")

    /** US-83 AC6. Only the launch reopen can take a phone draft. */
    @Test
    fun launchDrafts() {
        val states = listOf(LaunchDraft.Waiting, LaunchDraft.Open(4), LaunchDraft.Ended)
        for ((event, expected) in listOf(
            LaunchEvent.Opened(4) to listOf(LaunchDraft.Open(4), LaunchDraft.Open(4), LaunchDraft.Ended),
            LaunchEvent.Opened(5) to listOf(LaunchDraft.Open(5), LaunchDraft.Ended, LaunchDraft.Ended),
            LaunchEvent.End to List(3) { LaunchDraft.Ended },
        )) assertEquals(expected, states.map { transition(it, event) })
        val now = OpenRecord("new", old.health, emptyMap(), 4)
        assertEquals(listOf(false, true, false), states.map { it.accepts(old.seen, now) })
        val other = Seen("other", 0, "", "", emptyMap())
        assertFalse(LaunchDraft.Open(4).accepts(other, now))
    }

    @Test
    fun everyStateAnswersEveryEvent() {
        val events = listOf(CreateBegan, SaveBegan, Landed(new), FoundNone, CannotOpen(damaged), RetryBegan, Erased(new, confirmed = true))
        val table = mapOf(
            Opening to listOf(Opening, Opening, Ready(new), NoRecord, damaged, Opening, Ready(new)),
            NoRecord to listOf(Opening) + List(6) { NoRecord },
            Ready(old) to listOf(Ready(old), Saving(old)) + List(5) { Ready(old) },
            Saving(old) to listOf(Saving(old), Saving(old), Ready(new), NoRecord, damaged, Saving(old), Ready(new)),
            newer to List(6) { newer } + Ready(new),
            damaged to List(6) { damaged } + Ready(new),
            unloaded to List(5) { unloaded } + Opening + Ready(new),
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("$state on $event", next, transition(state, event)) }
    }

    /** Only a write says whether the disk confirmed it. Until one does, every other event keeps what the last one said. */
    @Test
    fun aWriteThatWasNotConfirmedIsKnownUntilOneIs() {
        for (known in listOf(true, false)) {
            assertEquals(Saving(old, known), transition(Ready(old, known), SaveBegan))
            assertEquals("nothing written", Ready(new, known), transition(Saving(old, known), Landed(new)))
            for (written in listOf(true, false)) {
                assertEquals(Ready(new, written), transition(Saving(old, known), Landed(new, written)))
                assertEquals(Ready(new, written), transition(Saving(old, known), Erased(new, written)))
            }
        }
        assertEquals(Ready(new, false), transition(Opening, Landed(new, false)))
        assertEquals(Ready(new, false), transition(damaged, Erased(new, false)))
    }

    @Test
    fun aClosedRecordSaysTheEnginesReasonWhenThereIsOne() {
        assertEquals("Your saved record could not be opened, so nothing will be saved over it. Update the app.", newer.words)
        assertEquals("Your saved record could not be opened, so nothing will be saved over it.", damaged.words)
        assertEquals("Your record did not load", unloaded.heading)
    }

    @Test
    fun noStatePrintsTheRecord() {
        for (state in listOf(Ready(old), Saving(old))) assertFalse(old.text in state.toString())
    }
}
