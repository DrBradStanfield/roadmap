package com.drstanfield.healthroadmap.screenings

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import java.util.concurrent.CountDownLatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC4. A screening opens as the iPhone's sheet does, and closes without losing an answer. */
class ScreeningSheetTest : ScreeningPages() {
    private val abnormal = arrayOf("colorectalMethod" to "fit_annual", "colorectalLastDate" to "2026-05", "colorectalResult" to "abnormal")
    private val pages get() = held.record.state.value.pages
    private val done = hasText("Done") and hasClickAction()

    /** A finger from the sheet's own top to the foot of the screen. */
    private fun swipeDown() {
        shell("input swipe 540 300 540 2200 200")
        Thread.sleep(700)
        stage.waitForIdle()
    }

    private fun isGone() {
        stage.waitUntil(20_000) { count(done) + count(isDialog()) == 0 }
        assertEquals(emptyList<Page>(), pages)
        stage.onNodeWithTag(HEALTH_LIST).fetchSemanticsNode()
    }

    @Test
    fun itStandsOverMyHealthAndDoneASwipeAndBackCloseIt() {
        show()
        for (close in listOf({ stage.onNode(done).performClick(); Unit }, ::swipeDown, ::goBack)) {
            openScreening("colorectal")
            assertEquals("My health is still behind it", 1, count(hasTestTag(HEALTH_LIST)))
            assertEquals("a sheet has no way back but Done", 0, count(hasContentDescription("Back")))
            close()
            isGone()
        }
        assertEquals(0, files.disk.recordsWritten)
    }

    @Test
    fun backLeavesOneThingAtATimeAndASwipeLeavesAll() {
        show()
        openScreening("colorectal")
        val question = "When should I be screened for colorectal cancer?"
        tap(question)
        waitUntil("the guide opens") { pages.last() is Page.Guide }
        stage.waitUntil(20_000) { count(done) == 0 && count(hasContentDescription("Back")) == 1 }
        goBack()
        stage.waitUntil(20_000) { count(done) == 1 }
        assertEquals(1, pages.size)
        tap(question)
        waitUntil("the guide opens") { pages.last() is Page.Guide }
        stage.waitForIdle()
        swipeDown()
        isGone()

        openScreening("colorectal")
        tap("Edit")
        waitFor("Edit test")
        goBack()
        stage.waitUntil(20_000) { count(done) == 1 }
        assertEquals(Screenings.Idle(), held.screenings.state)
        tap("Edit")
        waitFor("Edit test")
        tap("Abnormal")
        swipeDown()
        isGone()
        assertEquals("a test left open is left unsaved", Screenings.Idle() to 0, held.screenings.state to files.disk.recordsWritten)
    }

    private fun answerWhileTheDiskWaits(go: CountDownLatch) {
        files.disk.otherWriter = { go.await() }
        tap(checkNotNull(field("colorectal", "colorectal_followup_status")).label)
        val choice = hasText("Completed") and hasClickAction() and hasAnyAncestor(isPopup())
        stage.waitUntil(20_000) { count(choice) > 0 }
        stage.onNode(choice).performClick()
        waitUntil("it is saving") { held.screenings.state is Screenings.Saving }
        stage.waitUntil(20_000) { count(isPopup()) == 0 } // a menu still closing takes the swipe
        stage.waitForIdle()
        swipeDown()
        isGone()
        assertTrue(held.screenings.state is Screenings.Saving)
    }

    @Test
    fun anAnswerStillSavingAsTheSheetClosesIsSaved() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        val go = CountDownLatch(1)
        try {
            answerWhileTheDiskWaits(go)
        } finally {
            go.countDown()
        }
        rests()
        assertEquals("completed" to 1, answer("colorectalFollowupStatus") to files.disk.recordsWritten)
        assertEquals(Screenings.Idle(), held.screenings.state)
    }

    @Test
    fun anAnswerThatFailsAfterTheSheetClosedSaysSoOverMyHealth() {
        show(person(answers = abnormal))
        openScreening("colorectal")
        val go = CountDownLatch(1)
        try {
            answerWhileTheDiskWaits(go)
            files.disk.isFull = true
        } finally {
            go.countDown()
        }
        waitFor("That could not be saved.")
        waitFor("Not saved")
        tapInDialog("OK")
        isGone()
    }

    @Test
    fun aTestStillSavingHoldsTheSheet() {
        show()
        openScreening("colorectal")
        tap("Edit")
        waitFor("Edit test")
        tap("Abnormal")
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            tapBar("Save")
            waitUntil("it is saving") { (held.screenings.state as Screenings.Testing).entry.busy }
            swipeDown()
            goBack()
            shell("input tap 540 80")
            stage.waitForIdle()
            assertEquals(1, count(hasText("Edit test")))
            assertEquals(1, pages.size)
        } finally {
            go.countDown()
        }
        rests()
        stage.waitUntil(20_000) { count(done) == 1 }
        assertEquals(1 to "abnormal", files.disk.recordsWritten to active().last().result)
        swipeDown()
        isGone()
    }

    @Test
    fun thePsaRowClosesTheSheetAndOpensItsPage() {
        show(person(answers = arrayOf("prostateDiscussion" to "will_screen")))
        openScreening("prostate")
        tap(checkNotNull(content("prostate").measure).label)
        stage.waitUntil(20_000) { count(hasContentDescription("Add Data")) > 0 && count(isDialog()) == 0 }
        assertEquals(listOf("measure.psa"), pages.map { it.key })
        goBack()
        isGone()
    }
}
