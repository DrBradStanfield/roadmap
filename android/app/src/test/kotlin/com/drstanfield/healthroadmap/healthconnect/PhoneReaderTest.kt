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

    @Test fun rangeRefusalOnlyDropsThatRangeUS83AC22() = runBlocking {
        val steps = Metric.steps
        val rows = mutableListOf<Metric>()
        for (metric in listOf(steps, Metric.vo2Max, Metric.sleep)) readRange(metric, { Metric.entries.toSet() }) {
            if (metric == steps) throw SecurityException()
            if (metric == Metric.vo2Max) throw IllegalArgumentException()
            rows += metric
        }
        assertEquals(listOf(Metric.sleep), rows)
        try {
            readRange(steps, { emptySet() }) { throw SecurityException() }
            fail()
        } catch (lost: LostGrant) {
            assertEquals(steps, lost.metric)
        }
    }
}
