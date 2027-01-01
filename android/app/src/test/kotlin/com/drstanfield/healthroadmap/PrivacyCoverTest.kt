package com.drstanfield.healthroadmap

import com.drstanfield.healthroadmap.Cover.*
import com.drstanfield.healthroadmap.CoverEvent.*
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC24 */
class PrivacyCoverTest {
    @Test fun onlyTheSystemSheetKeepsThePageInView() {
        val table = mapOf(
            Front to listOf(Covered, BehindPrompt, Covered, Front),
            BehindPrompt to listOf(Covered, BehindPrompt, Covered, Front),
            Covered to listOf(Covered, Covered, Covered, Front),
        )
        for ((state, expected) in table) {
            assertEquals(expected, listOf(Pause, Prompt, Stop, Resume).map { transition(state, it) })
        }
    }
}
