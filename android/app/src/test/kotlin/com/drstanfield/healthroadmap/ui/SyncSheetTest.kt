package com.drstanfield.healthroadmap.ui

import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunEffect
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent
import com.drstanfield.healthroadmap.onboarding.transition as firstRun
import com.drstanfield.healthroadmap.record.Disconnect
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC6. A cloud opening ends the welcome, but leaves Sync open. */
class SyncSheetTest {
    @Test
    fun steps() {
        val ask = Disconnect.Question(1, CloudStep.Leave("state", "confirm"))
        val question = SyncSheet.Question(ask)
        val working = SyncSheet.Disconnecting
        // US-83 AC55
        val leaving = SyncSheet.LeavingRecovery
        val confirm = SyncSheet.RecoveryQuestion(ask)
        val blocked = SyncSheet.RecoveryFailed(Disconnect.Failed)
        val refused = SyncSheet.Refused("refused")
        for ((before, event, after) in listOf(
            Triple(SyncSheet.Connect, SyncEvent.Leave, leaving),
            Triple(SyncSheet.ConnectFailed("failed"), SyncEvent.Leave, leaving),
            Triple(leaving, SyncEvent.Close, leaving),
            Triple(leaving, SyncEvent.Answer("dropbox", ask), confirm),
            Triple(confirm, SyncEvent.Existing, SyncSheet.Connect),
            Triple(confirm, SyncEvent.Confirm(ask), leaving),
            Triple(confirm, SyncEvent.Opened, SyncSheet.Closed),
            Triple(leaving, SyncEvent.Answer("dropbox", Disconnect.Failed), blocked),
            Triple(blocked, SyncEvent.Leave, leaving),
            Triple(leaving, SyncEvent.Answer("dropbox", Disconnect.NothingCopied), SyncSheet.Closed),
            Triple(SyncSheet.Page, SyncEvent.Leave, working),
            Triple(working, SyncEvent.Leave, working),
            Triple(working, SyncEvent.Close, working),
            Triple(working, SyncEvent.Answer("google-drive", ask), question),
            Triple(question, SyncEvent.Open, SyncSheet.Page),
            Triple(question, SyncEvent.Leave, question),
            Triple(question, SyncEvent.Confirm(ask), working),
            Triple(SyncSheet.Page, SyncEvent.Confirm(ask), SyncSheet.Page),
            Triple(working, SyncEvent.Answer("google-drive", Disconnect.Failed), SyncSheet.DisconnectFailed),
            Triple(working, SyncEvent.Answer("google-drive", Disconnect.NothingCopied), SyncSheet.NothingCopied("google-drive")),
            Triple(working, SyncEvent.Answer("dropbox", Disconnect.NothingCopied), SyncSheet.NothingCopied("dropbox")),
            Triple(working, SyncEvent.Answer("google-drive", Disconnect.Done), SyncSheet.Page),
            Triple(SyncSheet.Closed, SyncEvent.Answer("google-drive", ask), SyncSheet.Closed),
            Triple(SyncSheet.Closed, SyncEvent.Open, SyncSheet.Page),
            Triple(SyncSheet.Closed, SyncEvent.Existing, SyncSheet.Connect),
            Triple(SyncSheet.Connect, SyncEvent.Opened, SyncSheet.Closed),
            Triple(SyncSheet.Page, SyncEvent.Opened, SyncSheet.Page),
            Triple(SyncSheet.Page, SyncEvent.Failure("refused"), refused),
            Triple(SyncSheet.Connect, SyncEvent.Failure("refused"), SyncSheet.ConnectFailed("refused")),
            Triple(SyncSheet.ConnectFailed("refused"), SyncEvent.Retry, SyncSheet.Connect),
            Triple(SyncSheet.ConnectFailed("refused"), SyncEvent.Opened, SyncSheet.Closed),
            Triple(refused, SyncEvent.Retry, SyncSheet.Page),
            Triple(working, SyncEvent.Answer("google-drive", Disconnect.Unsent), SyncSheet.Unsent),
            Triple(refused, SyncEvent.Close, SyncSheet.Closed),
            Triple(SyncSheet.Connect, SyncEvent.Close, SyncSheet.Closed),
            Triple(SyncSheet.Page, SyncEvent.Close, SyncSheet.Closed),
        )) assertEquals(after, transition(before, event))
        assertEquals(FirstRun.Deciding to FirstRunEffect.Resume, firstRun(FirstRun.Welcome(), FirstRunEvent.Connected))
        for (before in listOf(FirstRun.Starting, FirstRun.Done)) {
            assertEquals(FirstRun.Done to null, firstRun(before, FirstRunEvent.Connected))
        }
    }
}
