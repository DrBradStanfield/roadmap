package com.drstanfield.healthroadmap.reminders

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** US-83 AC9. Android owns both the notification and the pending broadcast. */
class PhoneDeliveryTest {
    private val app = instrumentation.targetContext.applicationContext as Application
    private val manager = checkNotNull(app.getSystemService(NotificationManager::class.java))
    private fun notice() = manager.activeNotifications.firstOrNull { it.id == 1 }?.notification
    private fun alarm() = PendingIntent.getBroadcast(app, 0, Intent(app, ReminderReceiver::class.java),
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)

    @Test fun eraseCancelsThePrivateNoticeAndAlarm() = runBlocking {
        val files = StoreStage("phone-delivery")
        val phone = PhoneDelivery(app)
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                instrumentation.uiAutomation.grantRuntimePermission(app.packageName, Manifest.permission.POST_NOTIFICATIONS)
            }
            files.record.writeText(StoreStage.sample)
            val store = RecordStore(RecordFile(files.folder), Reminders(phone)) { StoreStage.engine }
            val epoch = store.opened().seen.epoch
            phone.cancel()
            waitUntil("no old notice") { notice() == null }
            assertNull(alarm())
            store.remind(ReminderEvent.TappedOn(1))
            store.remind(ReminderEvent.Asked(1, true, null, epoch, null))
            assertNotNull(alarm())
            phone.post()
            waitUntil("posted") { notice() != null }
            val posted = checkNotNull(notice())
            val words = app.assets.open("shared-constants.json").bufferedReader().use { QuestionWords.read(it.readText()).reminderWords }
            assertEquals(Notification.VISIBILITY_PRIVATE, posted.visibility)
            assertEquals(words.sender, posted.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString())
            assertEquals(words.body, posted.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString())

            assertEquals(Erase.Finished(EraseOutcome.Deleted), store.erases())
            waitUntil("cancelled") { notice() == null }
            assertNull(alarm())
        } finally {
            phone.cancel()
            files.clear()
        }
    }
}
