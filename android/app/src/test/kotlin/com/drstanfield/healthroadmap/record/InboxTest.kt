package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.engine.InboxScope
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

    @Test fun oneAnswerUntilTheCommandEnds() {
        for (before in listOf(InboxQuestion.Free, InboxQuestion.Claimed)) {
            for (agree in listOf(true, false)) {
                val waiting = transition(before, InboxQuestionEvent.Answer(agree))
                assertTrue(waiting is InboxQuestion.Answering)
                assertSame(waiting, transition(waiting, InboxQuestionEvent.Claim))
                assertSame(if (agree) InboxQuestion.Free else before, transition(waiting, InboxQuestionEvent.Done))
            }
        }
        assertSame(InboxQuestion.Claimed, transition(InboxQuestion.Free, InboxQuestionEvent.Claim))
    }

    @Test fun onlyANewReviewNeedsAQuietScreen() {
        for (quiet in listOf(true, false)) {
            assertEquals(if (quiet) ReviewPresentation.Shown else ReviewPresentation.Closed, transition(ReviewPresentation.Prepared, quiet))
            assertSame(ReviewPresentation.Shown, transition(ReviewPresentation.Shown, quiet))
            assertSame(ReviewPresentation.Closed, transition(ReviewPresentation.Closed, quiet))
        }
    }
}
