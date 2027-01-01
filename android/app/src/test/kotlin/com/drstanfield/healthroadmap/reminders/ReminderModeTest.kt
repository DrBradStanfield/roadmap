package com.drstanfield.healthroadmap.reminders

import java.security.MessageDigest
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class ReminderModeTest {
    /** US-83 AC25 */
    @Test fun onlyTheCurrentRefusalOpensAnAlert() {
        val asking = ReminderMode.Asking(1)
        for ((from, expected) in listOf(
            asking to ReminderMode.Refused,
            ReminderMode.Asking(2) to ReminderMode.Asking(2),
            ReminderMode.Off to ReminderMode.Off,
        )) assertEquals(expected, transition(from, ReminderEvent.Denied(1)))
        assertEquals(ReminderMode.Off, transition(ReminderMode.Refused, ReminderEvent.TappedOff))
    }

    private val tableSHA256 = "daf4fe7270ae72e21fc564878f4a63d58e03b45c66451a4dbced10c8e58bb4cc"

    @Serializable
    private class Row(val mode: Value, val event: Value, val next: Value)

    @Serializable
    private class Value(
        val kind: String,
        val attempt: Long? = null,
        val epoch: Long? = null,
        val granted: Boolean? = null,
        val askedAt: Long? = null,
        val lastRead: Long? = null,
    ) {
        fun mode() = when (kind) {
            "off" -> ReminderMode.Off
            "asking" -> ReminderMode.Asking(checkNotNull(attempt))
            "on" -> ReminderMode.On(checkNotNull(epoch))
            "paused" -> ReminderMode.Paused(epoch)
            else -> error(kind)
        }

        fun event() = when (kind) {
            "incompatible" -> ReminderEvent.Incompatible(epoch)
            "compatible" -> ReminderEvent.Compatible
            "tappedOn" -> ReminderEvent.TappedOn(checkNotNull(attempt))
            "tappedOff" -> ReminderEvent.TappedOff
            "asked" -> ReminderEvent.Asked(checkNotNull(attempt), checkNotNull(granted), epoch, askedAt, lastRead)
            "read" -> ReminderEvent.Read(epoch)
            "erased" -> ReminderEvent.Erased
            else -> error(kind)
        }
    }

    @Test fun consentTable() {
        val bytes = checkNotNull(javaClass.getResource("/reminder-mode-cases.json")).readBytes()
        assertEquals(tableSHA256, MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) })
        val rows = Json { ignoreUnknownKeys = true }.decodeFromString<List<Row>>(bytes.decodeToString())
        assertEquals(105, rows.size)
        rows.forEachIndexed { index, row ->
            assertEquals("row $index", row.next.mode(), transition(row.mode.mode(), row.event.event()))
        }
    }
}
