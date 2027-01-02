package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.drstanfield.healthroadmap.bridge.AlcoholChoice
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.shell
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.AboutYouEvent
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.profile
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.OnFile
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val ASKS = "Do you drink alcohol?"
private const val ASKS_AGAIN = "Do you still drink alcohol?"
private const val STAYS = "This stays on your plan because the advice applies to anyone who drinks. You can change your answer in About you."

/** US-83 AC5. The alcohol answer, on About you and where its suggestion is dismissed. */
class AlcoholQuestionTest : DeletePages() {
    /** As a new launch reads it from the file. */
    private val saved get() = runBlocking { files.store().opened().profile.alcohol }

    private fun openCard() {
        waitFor("My health")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Reduce alcohol intake"))
        tapInList("Reduce alcohol intake")
        waitFor("Dismiss")
    }

    private fun tapInList(words: String) {
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(words))
        stage.onNode(hasText(words) and hasClickAction()).performClick()
    }

    private fun ask(title: String = ASKS) {
        tapInList("Dismiss")
        waitFor(title)
    }

    private fun openAboutYou() {
        waitFor("My health")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("My health"))
        stage.onNodeWithContentDescription("Settings").performClick()
        waitFor("Alcohol")
    }

    private fun choose(answer: String) {
        tap("Alcohol")
        pick(answer)
        rests()
    }

    private fun rests() = waitUntil("the save is over") { held.aboutYou.state !is AboutYou.Saving }.also { stage.waitForIdle() }

    @Test
    fun aboutYouSavesShowsAndClearsEachAnswer() {
        show()
        openAboutYou()
        stage.onNode(hasText("Alcohol") and hasText("Not answered")).fetchSemanticsNode()
        for ((words, answer) in listOf("I drink" to "drinks", "I don't drink" to "none", "Not answered" to null)) {
            choose(words)
            assertEquals(answer, saved)
            stage.onNode(hasText("Alcohol") and hasText(words)).fetchSemanticsNode()
            val written = files.disk.recordsWritten
            choose(words)
            assertEquals("the same answer is not saved again", written, files.disk.recordsWritten)
        }
        assertEquals(List(3) { HapticFeedbackType.Confirm }, touches)
    }

    @Test
    fun dismissSavesAnAnswerAndIStillDrinkSavesNothing() {
        show()
        openCard()
        // US-83 AC65
        assertEquals(listOf(HapticFeedbackType.SegmentTick), touches)
        ask()
        waitFor("Your answer is kept in your record. You can change it in About you.")
        stage.assertNothingIsCut()
        tapInDialog("Cancel")
        stage.waitForIdle()
        assertEquals("closing saves nothing", 0, files.disk.recordsWritten)
        ask()
        tapInDialog("I drink")
        rests()
        assertEquals("drinks", saved)

        ask(ASKS_AGAIN)
        waitFor("Tell us if this has changed.")
        val before = files.record.readText()
        tapInDialog("I still drink")
        waitFor(STAYS)
        assertEquals("a choice with no answer clears nothing", before, files.record.readText())
        tapInDialog("OK")
        stage.waitForIdle()
        assertEquals(0, count(isDialog()))

        ask(ASKS_AGAIN)
        tapInDialog("I've stopped")
        rests()
        assertEquals("none", saved)
        stage.waitUntil(20_000) { count(hasText("Reduce alcohol intake")) == 0 }
        openAboutYou()
        stage.onNode(hasText("Alcohol") and hasText("I don't drink")).fetchSemanticsNode()
    }

    @Test
    fun anAnswerThatIsNotConfirmedSaysSoAndIsSavedByTheSameAnswerAgain() {
        show()
        openAboutYou()
        files.disk.folderSyncFails = true
        repeat(2) {
            choose("I drink")
            waitFor(MAYBE_SAVED)
        }
        files.disk.folderSyncFails = false
        choose("I drink")
        assertEquals(AboutYou.Showing(), held.aboutYou.state)
        val before = files.disk.recordsWritten
        choose("I drink")
        assertEquals("a saved answer chosen again writes nothing", AboutYou.Showing() to before, held.aboutYou.state to files.disk.recordsWritten)
        goBack()
        openCard()
        files.disk.folderSyncFails = true
        ask(ASKS_AGAIN)
        tapInDialog("I've stopped")
        waitFor(MAYBE_SAVED)
        assertEquals("it may be saved, so nothing says it is not", 0, count(hasText("Not saved")))
        tapInDialog("OK")
        files.disk.folderSyncFails = false
        assertEquals("none", saved)
    }

    @Test
    fun aFullPhoneKeepsTheOldAnswerAndSaysSo() {
        show()
        openAboutYou()
        choose("I drink")
        files.disk.isFull = true
        choose("Not answered")
        waitFor("That could not be saved.")
        stage.onNode(hasText("Alcohol") and hasText("I drink")).fetchSemanticsNode()
        goBack()
        openCard()
        ask(ASKS_AGAIN)
        tapInDialog("I've stopped")
        waitFor("Not saved")
        stage.onNode(hasText("That could not be saved.")).fetchSemanticsNode()
        assertEquals("drinks", saved)
        tapInDialog("OK")
        files.disk.isFull = false
        ask(ASKS_AGAIN)
        tapInDialog("I've stopped")
        rests()
        assertEquals("none", saved)
    }

    @Test
    fun aSecondTapWhileItSavesDoesNothing() {
        show()
        openCard()
        ask()
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain {
                held.aboutYou.send(AboutYouEvent.Chosen(AlcoholChoice("", "drinks")))
                held.aboutYou.send(AboutYouEvent.Chosen(AlcoholChoice("", "none")))
            }
            openAboutYou()
            stage.onNode(hasText("Alcohol") and hasClickAction()).assertIsNotEnabled()
        } finally {
            go.countDown()
        }
        rests()
        assertEquals("drinks" to 1, saved to files.disk.recordsWritten)
    }

    /** The model takes no second change then, so the tap would do nothing and say nothing. */
    @Test
    fun dismissIsOffWhileAnEarlierChangeIsSaved() {
        show()
        openCard()
        val dismiss = stage.onNode(hasText("Dismiss") and hasClickAction())
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain { held.aboutYou.send(AboutYouEvent.Picked(EngineEdit.Profile(sex = "female"))) }
            stage.waitForIdle()
            dismiss.assertIsNotEnabled()
        } finally {
            go.countDown()
        }
        rests()
        dismiss.assertIsEnabled()
    }

    @Test
    fun anEraseClosesTheQuestionAndALateAnswerSavesNothing() {
        show()
        openCard()
        ask()
        assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { store.erases() })
        waitUntil("the question goes") { held.aboutYou.state == AboutYou.Showing() }
        waitFor("Your health record and reminders are deleted.")
        assertEquals(0, count(hasText(ASKS)))
        val after = files.record.readText()
        onMain { held.aboutYou.send(AboutYouEvent.Chosen(AlcoholChoice("", "drinks"))) }
        stage.waitForIdle()
        assertEquals(AboutYou.Showing(), held.aboutYou.state)
        assertEquals(after, files.record.readText())
        assertTrue(OnFile(after).isEmpty)
    }

    /** This window finds the erase only as it saves the answer, which was asked for over the record before it. */
    @Test
    fun anAnswerGivenAfterAnEraseElsewhereIsNotSaved() {
        show()
        openCard()
        ask()
        assertEquals(Erase.Finished(EraseOutcome.Deleted), runBlocking { files.store().erases() })
        val after = files.record.readText()
        tapInDialog("I drink")
        waitUntil("the old record's page goes") { store.eraser.state.value == Erase.Idle && held.aboutYou.state == AboutYou.Showing() }
        stage.waitForIdle()
        assertEquals(after, files.record.readText())
        assertEquals("nothing is said of a record that is gone", 0, count(isDialog()))
    }

    /** The tap comes before this window has heard of the erase. */
    @Test
    fun anAnswerTappedAsTheRecordIsErasedIsNotSaved() {
        show()
        openCard()
        ask()
        val after = onMain {
            runBlocking { store.erases() }
            assertTrue(held.aboutYou.state is AboutYou.Asking)
            held.aboutYou.send(AboutYouEvent.Chosen(AlcoholChoice("", "drinks")))
            files.record.readText()
        }
        waitUntil("the question goes") { held.aboutYou.state == AboutYou.Showing() }
        runBlocking { store.opened() }
        assertEquals(after, files.record.readText())
    }

    /** The phone's own text size, because a dialog takes no other. */
    @Test
    fun everyStepIsWholeAtTwiceTheTextSize() {
        shell("settings put system font_scale 2.0")
        try {
            waitUntil("the text is large") { stage.activity.resources.configuration.fontScale == 2f }
            show(dark = true)
            openAboutYou()
            stage.assertNothingIsCut()
            choose("I drink")
            tap("Alcohol")
            waitFor("Not answered")
            stage.assertNothingIsCut()
            pick("I drink")
            goBack()
            openCard()
            ask(ASKS_AGAIN)
            stage.assertNothingIsCut()
            tapInDialog("I still drink")
            waitFor(STAYS)
            stage.assertNothingIsCut()
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }
}
