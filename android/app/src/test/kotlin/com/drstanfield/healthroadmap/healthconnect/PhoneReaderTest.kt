package com.drstanfield.healthroadmap.healthconnect

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class PhoneReaderTest {
    @Test fun lastPageAndCyclesUS83AC22() = runBlocking {
        for (answers in listOf(listOf(null), listOf(""), listOf("a", ""), listOf("a", "a"), listOf("a", "b", "a"))) {
            val asked = mutableListOf<String?>()
            forEachPage { token ->
                asked += token
                answers[asked.lastIndex]
            }
            assertEquals(listOf<String?>(null) + answers.dropLast(1), asked)
        }
    }

    @Test fun aRefusedReadIsAFailureWhileTheGrantStandsUS83AC22() = runBlocking {
        val steps = Metric.steps
        for (refusal in listOf(SecurityException(), IllegalArgumentException())) try {
            readRange(steps, { Metric.entries.toSet() }) { throw refusal }
            fail()
        } catch (failed: IllegalStateException) {
            assertSame(refusal, failed.cause)
        }
        try {
            readRange(steps, { emptySet() }) { throw SecurityException() }
            fail()
        } catch (lost: LostGrant) {
            assertEquals(steps, lost.metric)
        }
    }
}
