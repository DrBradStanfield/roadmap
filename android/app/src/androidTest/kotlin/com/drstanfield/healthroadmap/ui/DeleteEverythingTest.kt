package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import com.drstanfield.healthroadmap.Export
import com.drstanfield.healthroadmap.shareRecord
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.answer
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.opened
import java.util.concurrent.CountDownLatch
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC8. "Delete all my data" as it is tapped. */
class DeleteEverythingTest : DeletePages() {
    /** US-83 AC16 */
    @Test
    fun erasingAfterTheChooserReturnsClearsTheCopy() {
        show()
        val app = stage.activity.application
        val export = held.record.export
        val file = onMain {
            export.start("health-roadmap.json")
            val copy = (export.state as Export.Writing).file
            shareRecord(app, copy, "{}")
            export.ready(copy)
            export.returned()
            copy
        }
        assertTrue(file.exists())
        openDelete()
        askTwice()
        waitFor(DELETED)
        assertTrue(!file.exists())
    }

    @Test
    fun everythingGoesOnlyAfterTheSecondYesAndTheQuestionsStartAgain() {
        show()
        held.record.kept = mapOf("a card" to listOf(true))
        openDelete()
        tap("Delete everything")
        waitFor("This cannot be undone.")
        tapInDialog("Cancel")
        stage.waitForIdle()
        assertEquals(StoreStage.sample, files.record.readText())
        assertEquals(Erase.Idle, store.eraser.state.value)

        askTwice()
        waitFor(DELETED)
        assertTrue(OnFile(files.record.readText()).isEmpty)
        assertEquals("the questions wait for OK", FirstRun.WaitingForIdle, held.firstRun.state)
        assertEquals("no page is left under the answer", emptyList<Page>(), held.record.state.value.pages)
        assertEquals(emptyMap<String, List<Any?>>(), held.record.kept)
        tapInDialog("OK")
        assertAsksTheFirstQuestionEmpty()
        assertEquals("first run has no Delete", 0, count(hasText("Delete all my data")))
        goBack()
    }

    @Test
    fun aNewActivityOpensBeforeTheEraseIsRead() {
        show()
        openDelete()
        askTwice()
        waitFor(DELETED)
        onMain { Held() }
    }

    @Test
    fun aRefusalStaysOnThePageAndLosesNothing() {
        show()
        openDelete()
        files.disk.isFull = true
        askTwice()
        waitFor(NOT_SAVED)
        tapInDialog("OK")
        stage.waitForIdle()
        assertEquals(StoreStage.sample, files.record.readText())
        assertEquals(listOf(Page.AboutYou, Page.Delete), held.record.state.value.pages)
        files.disk.isFull = false
        askTwice()
        waitFor(DELETED)
    }

    @Test
    fun anEraseThatIsNotConfirmedGoesBackToThePageToTryAgain() {
        show()
        openDelete()
        files.disk.folderSyncFails = true
        askTwice()
        waitFor(NOT_CONFIRMED)
        assertEquals("never said to be deleted", 0, count(hasText(DELETED)))
        tapInDialog("OK")
        waitFor("This deletes your health record and reminders on this phone.")
        waitUntil("the questions are ready behind Delete") { held.firstRun.state is FirstRun.Asking }
        files.disk.folderSyncFails = false
        askTwice()
        waitFor(DELETED)
        tapInDialog("OK")
        assertAsksTheFirstQuestionEmpty()
    }

    @Test
    fun nothingLeavesThePageWhileItErases() {
        show()
        openDelete()
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            askTwice()
            stage.waitUntil(20_000) { count(hasContentDescription("Loading")) == 1 }
            stage.assertNothingIsCut()
            stage.onNodeWithContentDescription("Back").assertIsNotEnabled()
            stage.onNode(hasText("Delete everything") and hasClickAction()).assertIsNotEnabled()
            goBack()
            stage.waitForIdle()
            assertEquals(Page.Delete, held.record.state.value.pages.last())
        } finally {
            go.countDown()
        }
        waitFor(DELETED)
    }

    @Test
    fun aDamagedRecordIsRemovedFromTheScreenThatCouldNotOpenIt() {
        val bytes = StoreStage.sample.encodeToByteArray().copyOf(900)
        show(bytes)
        waitFor("Your record could not be opened")
        stage.assertNothingIsCut()
        tap("Settings")
        waitFor("Done")
        tap("Delete all my data")
        askTwice()
        waitFor(DAMAGED)
        tapInDialog("Cancel")
        stage.waitForIdle()
        assertArrayEquals(bytes, files.record.readBytes())
        goBack()
        waitFor("Your record could not be opened")
        tap("Delete all my data")
        askTwice()
        waitFor(DAMAGED)
        files.disk.folderSyncFails = true
        tapInDialog("Delete everything")
        waitFor(NOT_CONFIRMED)
        tapInDialog("OK")
        // The questions are under the page, which stays so that the erase can be tried again.
        waitFor("This deletes your health record and reminders on this phone.")
        files.disk.folderSyncFails = false
        askTwice()
        waitFor(DELETED)
        tapInDialog("OK")
        assertAsksTheFirstQuestionEmpty()
    }

    @Test
    fun aRecordThatCannotBeReadSaysSoAndIsNotAskedAbout() {
        show()
        openDelete()
        files.disk.readFails = true
        askTwice()
        waitFor(NOT_READ)
        files.disk.readFails = false
        assertEquals(StoreStage.sample, files.record.readText())
    }

    /** A new activity over the same store, as after a turn of the phone. */
    @Test
    fun theAnswerWaitsForThePersonWhateverHappensToTheScreen() {
        show()
        openDelete()
        askTwice()
        waitFor(DELETED)
        held = onMain { Held() }
        draw()
        waitFor(DELETED)
        tapInDialog("OK")
        assertAsksTheFirstQuestionEmpty()
    }

    /** The phone's own text size, because a dialog takes no other. */
    @Test
    fun everyStepIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            show(StoreStage.sample.encodeToByteArray().copyOf(900), dark = true)
            waitFor("Your record could not be opened")
            stage.assertNothingIsCut()
            tap("Settings")
            tap("Delete all my data")
            waitFor("This deletes your health record and reminders on this phone.")
            stage.assertNothingIsCut()
            tap("Delete everything")
            waitFor("This cannot be undone.")
            stage.assertNothingIsCut()
            tapInDialog("Delete everything")
            waitFor(DAMAGED)
            stage.assertNothingIsCut()
            tapInDialog("Delete everything")
            waitFor(DELETED)
            stage.assertNothingIsCut()
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }
}
