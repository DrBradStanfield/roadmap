package com.drstanfield.healthroadmap.ui

import com.drstanfield.healthroadmap.onboarding.*
import com.drstanfield.healthroadmap.ui.Prompt.*
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC23 */
class PromptsTest {
    private val rules = PromptRules(3, 3, 1, 2)
    private val due = PromptHistory(3, days = setOf("a", "b", "c"))
    private val quiet = Moment(quiet = true, disconnected = true, card = true)

    @Test fun onlyPersonalSavesCountAndDaysAreDistinct() {
        val first = PromptHistory().changed("a", false, rules)
        val two = first.changed("a", true, rules).changed("b", true, rules)
        assertEquals(Idle, transition(Idle, two, quiet, rules, "v"))
        assertEquals(due, two.changed("c", true, rules))
        assertEquals(due, due.changed("d", true, rules))
    }

    @Test fun offersWaitForAQuietListAndBackupGoesFirst() {
        val spent = due.copy(offered = true)
        val asked = spent.copy(version = "v")
        val blocked = quiet.copy(quiet = false)
        for ((history, moment, expected) in listOf(
            Triple(due, quiet, WaitingBackup),
            Triple(due, blocked, Idle),
            Triple(due, quiet.copy(disconnected = false), WaitingReview),
            Triple(spent, quiet.copy(card = false), Idle),
            Triple(spent, quiet, WaitingReview),
            Triple(asked, quiet, Idle),
        )) assertEquals(expected, transition(Idle, history, moment, rules, "v"))
        assertEquals(WaitingReview, transition(Idle, asked, quiet, rules, "next"))
        for (waiting in listOf(WaitingBackup, WaitingReview)) {
            assertEquals(Idle, transition(waiting, due, blocked, rules, "v"))
        }
        assertEquals(Backup, transition(WaitingBackup, PromptEvent.Elapsed))
        assertEquals(Review, transition(WaitingReview, PromptEvent.Elapsed))
        assertEquals(Idle, transition(Idle, PromptEvent.Elapsed))
        assertEquals(Idle, transition(Backup, PromptEvent.Close))
    }
}
