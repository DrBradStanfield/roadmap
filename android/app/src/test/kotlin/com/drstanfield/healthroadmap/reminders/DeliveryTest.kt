package com.drstanfield.healthroadmap.reminders

import com.drstanfield.healthroadmap.bridge.PhoneReminders
import com.drstanfield.healthroadmap.bridge.ReminderNotification
import com.drstanfield.healthroadmap.record.FakeDisk
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.reminders.ReminderEvent.*
import java.io.File
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC9. Each boot reads only what the previous turn kept. */
class DeliveryTest {
    private val morning = ZonedDateTime.parse("2027-03-31T10:00+13:00[Pacific/Auckland]")
    private val file = RecordFile(File("Record"), FakeDisk())
    private var posts = 0
    private var alarm: ZonedDateTime? = null
    private var permission = Permission.Allowed
    private val phone = object : Delivery {
        override fun permission() = permission
        override fun cancel() { alarm = null }
        override fun replace(next: ZonedDateTime?) { alarm = next }
        override fun post() { posts++ }
    }
    private var reminders = Reminders(phone)
    private fun dates(vararg days: Long) = PhoneReminders(0, emptyList(), days.map {
        ReminderNotification("", morning.plusDays(it).toLocalDate().toString(), emptyList(), 11)
    })

    private fun turn(now: ZonedDateTime, event: ReminderEvent? = null, answer: PhoneReminders? = dates(0, 4),
                     boot: Boolean = false, text: String = "same", header: Long? = null) {
        if (boot) reminders = Reminders(phone).also { it.restore(file) }
        reminders.refresh(file, 0, event, answer, header, text, boot, now)
    }

    private fun enable(now: ZonedDateTime) {
        turn(now, TappedOn(1))
        turn(now, Asked(1, true, null, 0, null))
    }

    @Test fun missedMorningAndRepeatedBoots() {
        enable(morning)
        assertEquals(morning.plusHours(1), alarm)
        for ((day, count) in listOf(2L to 1, 2L to 1, 3L to 1, 5L to 2, 6L to 2)) {
            turn(morning.plusDays(day), answer = dates(8), boot = true)
            assertEquals(count, posts)
            assertEquals(morning.plusDays(if (day < 4) 4L else 8L).plusHours(1), alarm)
        }
    }

    @Test fun optInAfterTheHourAndOptOut() {
        enable(morning.plusHours(2))
        turn(morning.plusHours(3), boot = true)
        assertEquals(0, posts)
        assertEquals(morning.plusDays(4).plusHours(1), alarm)
        turn(morning, TappedOff)
        assertNull(file.reminders())
        turn(morning, boot = true)
        assertNull(alarm)
    }

    @Test fun unreadableBootRestoresOnlyTheNextAlarm() {
        enable(morning)
        alarm = null
        turn(morning.plusDays(1), answer = null, boot = true)
        assertEquals(morning.plusDays(4).plusHours(1), alarm)
        assertEquals(0, posts)
        turn(morning.plusDays(1), answer = dates(4))
        assertEquals(1, posts)
    }

    @Test fun onlyCloudEvidenceReleasesAPause() {
        enable(morning)
        turn(morning, Incompatible(null))
        assertNull(alarm)
        turn(morning, boot = true)
        assertEquals(ReminderMode.Paused(0), reminders.view.value.mode)
        assertNull(alarm)
        turn(morning, Incompatible(0))
        assertEquals(ReminderMode.On(0), reminders.view.value.mode)
        assertEquals(morning.plusHours(1), alarm)
        turn(morning, Incompatible(1))
        turn(morning, boot = true)
        assertEquals(ReminderMode.Paused(null), reminders.view.value.mode)
        turn(morning, Compatible)
        assertEquals(ReminderMode.Off, reminders.view.value.mode)
        assertNull(alarm)
    }

    @Test fun higherLocalCountEndsConsentWithoutReleasingTheCloudPause() {
        enable(morning)
        turn(morning, Incompatible(null))
        turn(morning, answer = null, header = 1)
        turn(morning, boot = true)
        assertEquals(ReminderMode.Paused(null), reminders.view.value.mode)
        assertNull(alarm)
    }

    @Test fun changedBytesAndUnreadableRecords() {
        enable(morning)
        turn(morning.plusDays(1), answer = dates(8), boot = true, text = "changed")
        assertEquals(0, posts)
        assertEquals(morning.plusDays(8).plusHours(1), alarm)
        turn(morning, answer = null)
        assertEquals(morning.plusDays(8).plusHours(1), alarm)
        assertEquals(0L, reminders.view.value.mode.consent)
        turn(morning, answer = null, header = 1)
        assertNull(file.reminders())
        assertNull(reminders.view.value.mode.consent)
    }

    @Test fun eraseWithTheSameEpochAndLateGrant() {
        for (granted in listOf(false, true)) {
            turn(morning, TappedOn(1))
            if (granted) turn(morning, Asked(1, true, null, 0, null))
            assertTrue(file.clearReminders())
            reminders.erase(if (granted) 2L else 1L)
            turn(morning, Asked(1, true, null, 0, null))
            assertNull(file.reminders())
            assertNull(alarm)
        }
    }

    @Test fun permissionAnswersBelongToOneAttemptAndRecord() {
        for ((attempt, granted, epoch) in listOf(Triple(1L, false, 0L), Triple(1L, true, 1L), Triple(2L, true, 0L))) {
            turn(morning, TappedOn(1))
            turn(morning, Asked(attempt, granted, null, epoch, null))
            assertNull(file.reminders())
            assertNull(alarm)
            turn(morning, TappedOff)
        }
    }

    @Test fun revokedPermissionKeepsConsent() {
        enable(morning)
        permission = Permission.Settings
        turn(morning.plusHours(2))
        assertEquals(0L, reminders.view.value.mode.consent)
        assertNull(alarm)
        assertEquals(0, posts)
        permission = Permission.Allowed
        turn(morning.plusHours(3))
        assertEquals(1, posts)
    }
}
