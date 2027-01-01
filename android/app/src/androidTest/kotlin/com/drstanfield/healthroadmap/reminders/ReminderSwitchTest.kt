package com.drstanfield.healthroadmap.reminders

import android.content.Intent
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.ui.DELETED
import com.drstanfield.healthroadmap.ui.DeletePages
import java.time.ZonedDateTime
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC9. The real screens and store with a test delivery service. */
class ReminderSwitchTest : DeletePages() {
    private var permission = Permission.Allowed
    @Volatile private var alarm: ZonedDateTime? = null
    private var restrictions = Restrictions.Active
    private var checking: () -> Unit = {}
    private val reminders = Reminders(object : Delivery {
        override fun permission() = permission.also { checking() }
        override fun restrictions() = restrictions
        override fun cancel() { alarm = null }
        override fun replace(next: ZonedDateTime?) { alarm = next }
        override fun post() = Unit
    })
    private val words get() = stage.activity.model.words.reminderWords

    private fun about() {
        waitFor("My health")
        stage.onNodeWithContentDescription("About you").performClick()
        waitFor("Birth year")
    }

    private fun open() {
        show(reminders = reminders)
        runBlocking { store.resume() }
        about()
        waitFor(words.toggle)
    }

    @Test fun recreationDuringTheTapReleasesTheSwitch() {
        open()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        checking = {
            entered.countDown()
            release.await(20, TimeUnit.SECONDS)
        }
        try {
            tap(words.toggle)
            assertTrue(entered.await(20, TimeUnit.SECONDS))
            stage.activityRule.scenario.recreate()
            draw()
        } finally {
            release.countDown()
        }
        runBlocking { store.remind() }
        stage.waitUntil(20_000) { reminders.view.value.mode == ReminderMode.Off }
        stage.onNodeWithText(words.toggle).assertIsEnabled().assertIsOff()
        tap(words.toggle)
        stage.waitUntil(20_000) { alarm != null }
    }

    @Test fun onlyActiveRestrictionsOnEnabledRemindersNeedSettings() {
        open()
        stage.onNodeWithText(words.unused).assertDoesNotExist()
        tap(words.toggle)
        waitFor(words.unused)
        stage.onNodeWithText(words.openSettings).assertIsEnabled()
        restrictions = Restrictions.None
        runBlocking { store.resume() }
        stage.onNodeWithText(words.unused).assertDoesNotExist()
        stage.onNodeWithText(words.openSettings).assertDoesNotExist()
        stage.onNodeWithText(words.toggle).assertIsOn()
    }

    @Test fun switchAndDelete() {
        open()
        stage.onNodeWithText(words.toggle).assertIsOff()
        tap(words.toggle)
        stage.waitUntil(20_000) { alarm != null }
        stage.onNodeWithText(words.toggle).assertIsOn()
        val file = RecordFile(files.folder)
        assertNotNull(file.reminders())
        tap(words.toggle)
        stage.waitUntil(20_000) { alarm == null }
        assertNull(file.reminders())
        tap(words.toggle)
        stage.waitUntil(20_000) { alarm != null }
        tap("Delete all my data")
        waitFor("This deletes your health record and reminders on this phone.")
        askTwice()
        waitFor(DELETED)
        assertEquals(1L, store.eraseCount)
        assertNull(file.reminders())
        assertNull(alarm)
        assertEquals(ReminderMode.Off, reminders.view.value.mode)
    }

    /** US-83 AC25 */
    @Test fun refusedSwitchExplainsHowToEnableNotifications() {
        permission = Permission.Settings
        open()
        tap(words.toggle)
        waitFor("Notifications are off")
        stage.onNodeWithText(words.openSettings).assertIsEnabled()
        tapInDialog("OK")
        stage.waitUntil(20_000) { reminders.view.value.mode == ReminderMode.Off }
        stage.onNodeWithText("Notifications are off").assertDoesNotExist()
        stage.onNodeWithText(words.toggle).assertIsOff()
        assertNull(alarm)
    }

    @Test fun refusalAndReturnFromSettings() {
        permission = Permission.Settings
        open()
        stage.onNodeWithText(words.toggle).assertIsOff()
        waitFor(words.settings)
        assertNull(alarm)
        permission = Permission.Allowed
        runBlocking { store.resume() }
        stage.onNodeWithText(words.settings).assertDoesNotExist()
        stage.onNodeWithText(words.toggle).assertIsOff()
    }

    @Test fun warmTapLeavesTheDraftAndOtherwiseOpensMyHealth() {
        about()
        stage.onNodeWithText("Height").performClick()
        waitFor("Save")
        stage.onNode(hasSetTextAction()).performTextReplacement("")
        stage.waitForIdle()
        stage.activityRule.scenario.onActivity {
            val draft = it.aboutYou.state as AboutYou.Height
            instrumentation.callActivityOnNewIntent(it, Intent(OPEN_HEALTH))
            assertSame(draft, it.aboutYou.state)
        }
        tapInDialog("Cancel")
        stage.activityRule.scenario.onActivity {
            assertEquals(1, it.model.state.value.pages.size)
            instrumentation.callActivityOnNewIntent(it, Intent(OPEN_HEALTH))
            assertEquals(0, it.model.state.value.pages.size)
        }
    }
}
