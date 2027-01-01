package com.drstanfield.healthroadmap.record

import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.junit.Assert.*
import org.junit.Test

// US-83 AC59
class PullTest {
    @Test fun modes() {
        for (state in listOf(Pull.Idle, Pull.Refreshing, Pull.Draining)) {
            assertEquals(if (state == Pull.Idle) Pull.Refreshing else state, state.transition(Pull.Event.Start))
            assertEquals(if (state == Pull.Refreshing) Pull.Draining else state, state.transition(Pull.Event.Timeout))
            assertEquals(Pull.Idle, state.transition(Pull.Event.Done))
        }
    }

    @Test fun timeoutHidesTheSpinnerButDoesNotStartAnotherRead() = runBlocking {
        val pulls = Pulls(1)
        val gate = CompletableDeferred<Unit>()
        var calls = 0
        val parts = PullParts(null, { calls++; gate.await() }, null)
        withTimeout(5000) {
            pulls.start(this, parts)
            pulls.state.first { it == Pull.Draining }
            pulls.start(this, parts)
            gate.complete(Unit)
            pulls.state.first { it == Pull.Idle }
        }
        assertEquals(1, calls)
    }

    @Test fun enabledPartsOnlyAndOnePullEvenWhenOneFails() = runBlocking {
        for (mask in 0..7) {
            val calls = mutableListOf<Int>()
            val gate = CompletableDeferred<Unit>()
            fun part(bit: Int): (suspend () -> Unit)? = if (mask and bit == 0) null else suspend {
                calls.add(bit)
                if (bit == 1 && mask == 7) error("offline")
                gate.await()
            }
            val parts = PullParts(part(1), part(2), part(4))
            val pulls = Pulls()
            assertEquals(mask != 0, parts.available)
            coroutineScope {
                repeat(2) { pulls.start(this, parts) }
                gate.complete(Unit)
            }
            assertEquals(listOf(1, 2, 4).filter { mask and it != 0 }, calls.sorted())
            assertEquals(Pull.Idle, pulls.state.value)
        }
    }
}
