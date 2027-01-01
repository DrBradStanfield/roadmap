package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.record.Erase.ConfirmingLocal
import com.drstanfield.healthroadmap.record.Erase.Erasing
import com.drstanfield.healthroadmap.record.Erase.Finished
import com.drstanfield.healthroadmap.record.Erase.Idle
import com.drstanfield.healthroadmap.record.EraseEvent.Asked
import com.drstanfield.healthroadmap.record.EraseEvent.Closed
import com.drstanfield.healthroadmap.record.EraseEvent.Confirmed
import com.drstanfield.healthroadmap.record.EraseEvent.Ended
import com.drstanfield.healthroadmap.record.EraseEvent.FoundDamaged
import com.drstanfield.healthroadmap.record.EraseOutcome.Deleted
import com.drstanfield.healthroadmap.record.EraseOutcome.NotSaved
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Test

/** US-83 AC8. */
class EraserTest {
    private val bytes = "a value".encodeToByteArray()

    /** The state, the bytes a question is about, and the bytes an erase was started for. */
    private fun told(state: Erase, effect: RunErase?): List<Any?> =
        listOf(if (state is ConfirmingLocal) "asks" else state, (state as? ConfirmingLocal)?.bytes, if (effect == null) "nothing" else "runs", effect?.damaged)

    @Test
    fun everyStateAnswersEveryEvent() {
        val asks = ConfirmingLocal(bytes)
        val events = listOf(Asked, FoundDamaged(bytes), Confirmed, Ended(Deleted), Closed, EraseEvent.Interrupted)
        val table = mapOf(
            Idle to listOf(Erasing to RunErase(null), Idle to null, Idle to null, Idle to null, Idle to null, Finished(CloudErase.Unknown) to null),
            Erasing to listOf(Erasing to null, asks to null, Erasing to null, Finished(Deleted) to null, Erasing to null, Erasing to null),
            asks to listOf(asks to null, asks to null, Erasing to RunErase(bytes), asks to null, Idle to null, asks to null),
            Finished(NotSaved) to List(4) { Finished(NotSaved) to null } + (Idle to null) + (Finished(NotSaved) to null),
        )
        for ((state, row) in table) events.zip(row).forEach { (event, next) ->
            val (now, effect) = transition(state, event)
            assertEquals("$state on $event", told(next.first, next.second), told(now, effect))
        }
    }

    @Test
    fun twoTapsEraseOnce() = runBlocking {
        val asked = mutableListOf<RunErase>()
        val answer = CompletableDeferred<EraseEvent>()
        val eraser = Eraser { asked += it; answer.await() }
        repeat(3) { eraser.send(Asked) }
        eraser.send(Confirmed)
        eraser.send(Closed)
        assertSame(Erasing, eraser.state.value)
        answer.complete(Ended(Deleted))
        withTimeout(5_000) { eraser.state.first { it == Finished(Deleted) } }
        assertEquals(1, asked.size)
    }

    @Test
    fun nothingPrintsTheFile() {
        for (held in listOf(ConfirmingLocal(bytes), FoundDamaged(bytes), RunErase(bytes))) assertFalse("$held", "$held".any { it.isDigit() || it == '[' || it == '@' })
    }
}
