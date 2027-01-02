package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudEraseAnswer
import com.drstanfield.healthroadmap.bridge.EraseReason
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC6 */
class CloudEraseTest {
    @Test fun anEraseNeedsItsProviderAndAccount() {
        val owed = OwedErase("google-drive", "test-account", "waiting")
        val rows = listOf(
            Link.Connected("google-drive", "test-account", false),
            Link.Connected("dropbox", "test-account", false),
            Link.Connected("google-drive", "other", false),
            Link.Connected("google-drive", null, false),
        )
        assertEquals(listOf(true, false, false, false), rows.map(owed::belongsTo))
    }

    @Test fun countMovesOnlyAfterCleanup() {
        val counted = EraseWatch.Counted(1, "first")
        val checking = EraseWatch.Checking(counted)
        val next = EraseWatch.Counted(2, "next")
        val pending = EraseWatch.ChatPending(counted, next)
        val events = listOf(EraseLook.Begin, EraseLook.Refused, EraseLook.ChatFailed(next), EraseLook.Shown(next))
        val rows = mapOf(
            EraseWatch.Unseen to listOf(EraseWatch.Unseen, EraseWatch.Unseen, EraseWatch.Unseen, next),
            counted to listOf(checking, counted, counted, next),
            checking to listOf(checking, counted, pending, next),
            pending to listOf(pending, pending, pending, next),
        )
        for ((state, row) in rows) assertEquals(row, events.map { transition(state, it) })
    }

    @Test fun websiteAndPhoneChatsAreIndependent() {
        for (chat in listOf(true, false)) {
            for (website in listOf("erased", "unreachable", "unreadable")) {
                val answer = CloudEraseAnswer(true, erased = true, cloudChatErased = website == "erased",
                    cloudChatProblem = website.takeUnless { it == "erased" }, warning = "warning")
                assertEquals("done/$chat/$website warning", answer.outcome(chat).words { it })
            }
        }
    }

    @Test fun theEmailLineShowsOnlyWhenTheEmailsMayGoOn() {
        for ((cancel, stopped, line) in listOf(
            Triple(listOf("test-token"), true, ""), Triple(listOf("test-token"), false, " emailReminder"), Triple(null, false, ""),
        )) {
            val answer = CloudEraseAnswer(true, erased = true, cloudChatErased = true, cancel = cancel)
            assertEquals("done/true/erased$line", answer.outcome(true, "", answer.notes(stopped, "")).words { it })
        }
    }

    /** US-83 AC58 */
    @Test fun theDailySummariesAreNamedOnlyWhenTheyMayRemain() {
        for ((days, line) in listOf("" to " warning", "days" to " warning days", null to " warning healthDays")) {
            val answer = CloudEraseAnswer(true, erased = true, cloudChatErased = true, warning = "warning")
            assertEquals("done/true/erased$line", answer.outcome(true, days, answer.notes(true, days)).words { it })
        }
    }

    @Test fun outcomes() {
        val rows = listOf(
            CloudEraseAnswer(true, erased = true) to "done",
            CloudEraseAnswer(false, erased = true) to "waiting",
            CloudEraseAnswer(false, erased = true, refused = true) to "refused",
            CloudEraseAnswer(false, erased = false, reason = EraseReason.UNREACHABLE) to "unreachable",
            CloudEraseAnswer(false, erased = false, words = "reason") to "reason",
        )
        for ((answer, word) in rows) {
            val result = answer.outcome(true)
            val (next, _) = transition(Erase.Erasing, EraseEvent.Ended(result))
            assertEquals(answer.erased, next.recordDeleted)
            assertEquals(word, result.words { it }.substringBefore('/'))
            assertEquals(Erase.Idle, transition(next, EraseEvent.Closed).first)
        }
    }
}
