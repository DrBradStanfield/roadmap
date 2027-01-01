package com.drstanfield.healthroadmap.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class ExplanationTest {
    @Test fun directionsAndLandingsUS83AC67() {
        for ((index, position) in listOf(.125f, .625f, .625f, .125f).withIndex())
            assertEquals(position, bead(.125f, index), .001f)
        assertEquals(bead(0f, 2), bead(1f, 2), .001f)
        for ((time, count) in listOf(0f to 0, .54f to 0, .62f to 1, .72f to 2, .9f to 3))
            assertEquals(count, (0..2).count { flight(time, it) == 1f })
    }
}
