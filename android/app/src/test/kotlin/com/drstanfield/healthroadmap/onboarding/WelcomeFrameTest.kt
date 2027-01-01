package com.drstanfield.healthroadmap.onboarding

import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC5. The same frame follows a long pause as if every frame had been drawn. */
class WelcomeFrameTest {
    @Test
    fun theThreeScenesRepeat() {
        val frames = mapOf(
            0 to WelcomeFrame.Numbers(0),
            3599 to WelcomeFrame.Numbers(3599),
            3600 to WelcomeFrame.Record(0),
            7199 to WelcomeFrame.Record(3599),
            7200 to WelcomeFrame.Privacy(0),
            10799 to WelcomeFrame.Privacy(3599),
        )
        for ((ms, frame) in frames) {
            assertEquals(frame, welcomeFrame(ms))
            assertEquals(frame, welcomeFrame(10800 + ms))
            assertEquals(frame, welcomeFrame(108000 + ms))
        }
    }
}
