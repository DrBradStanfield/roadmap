package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.record.StoreEvent.CannotOpen
import com.drstanfield.healthroadmap.record.StoreEvent.CreateBegan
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

    @Test
    fun everyStateAnswersEveryEvent() {
        val events = listOf(CreateBegan, SaveBegan, Landed(new), FoundNone, CannotOpen(damaged), RetryBegan)
        val table = mapOf(
            Opening to listOf(Opening, Opening, Ready(new), NoRecord, damaged, Opening),
            NoRecord to listOf(Opening, NoRecord, NoRecord, NoRecord, NoRecord, NoRecord),
            Ready(old) to listOf(Ready(old), Saving(old), Ready(old), Ready(old), Ready(old), Ready(old)),
            Saving(old) to listOf(Saving(old), Saving(old), Ready(new), NoRecord, damaged, Saving(old)),
            newer to List(events.size) { newer },
            damaged to List(events.size) { damaged },
            unloaded to List(events.size - 1) { unloaded } + Opening,
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) -> assertEquals("$state on $event", next, transition(state, event)) }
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
