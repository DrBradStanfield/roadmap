package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.engine.InboxScope
import com.drstanfield.healthroadmap.engineupdates.SwapFacts
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC43–44 */
class InboxTest {
    @Test fun reviewStillBelongsToThisRecord() {
        val start = InboxScope(1, "first", 2, "before")
        fun seen(session: Long? = 1, erase: String = start.erase) = Seen(erase, 0, "", "", emptyMap(), session)
        assertTrue(start.matches(start.copy(), seen()))
        for (other in listOf(null, start.copy(session = 2), start.copy(account = "second"),
            start.copy(generation = 3), start.copy(erase = "after"))) {
            assertFalse(start.matches(other, seen()))
        }
        assertFalse(start.matches(start, seen(null)))
        assertFalse(start.matches(start, seen(2)))
        assertFalse(start.matches(start, seen(erase = "after")))
    }

    @Test fun swapWaitsForInbox() {
        assertTrue(SwapFacts().quiet())
        assertFalse(SwapFacts(inbox = true).quiet())
    }
}
