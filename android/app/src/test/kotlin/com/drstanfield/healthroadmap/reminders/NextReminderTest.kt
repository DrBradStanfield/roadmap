package com.drstanfield.healthroadmap.reminders

import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import org.junit.Assert.assertEquals
import org.junit.Test

class NextReminderTest {
    @Test fun oneAlarm() {
        val zone = ZoneId.of("Pacific/Auckland")
        val today = LocalDate.parse("2027-03-31")
        val yesterday = today.minusDays(1)
        val tomorrow = today.plusDays(1)
        val later = today.plusDays(2)
        val morning = today.atTime(8, 59, 59).atZone(zone)
        val nine = morning.plusSeconds(1)
        val late = today.atTime(23, 59).atZone(zone)

        fun check(days: List<LocalDate>, now: ZonedDateTime, last: LocalDate?, post: Boolean, next: LocalDate?) {
            assertEquals("$days at $now after $last", NextReminder(post, next?.atTime(9, 0)?.atZone(zone)), nextReminder(days.map { it.atTime(9, 0) }, now, last))
        }

        check(emptyList(), late, null, false, null)
        check(listOf(yesterday), late, null, true, null)
        check(listOf(yesterday, tomorrow, later), late, null, true, tomorrow)
        check(listOf(today, tomorrow), morning, yesterday, false, today)
        check(listOf(today, tomorrow, later), nine, null, true, tomorrow)
        check(listOf(today), late, yesterday, true, null)
        check(listOf(today, today, tomorrow), late, null, true, tomorrow)
        check(listOf(today, tomorrow), late, today, false, tomorrow)
        check(listOf(today, tomorrow), morning, today, false, tomorrow)
        check(listOf(today, tomorrow, later), late, tomorrow, true, tomorrow)
    }

    @Test fun localMorningAcrossGaps() {
        for ((start, expected) in listOf(
            "2027-09-25T12:00+12:00[Pacific/Auckland]" to "2027-09-26T09:00+13:00[Pacific/Auckland]",
            "2027-04-03T12:00+13:00[Pacific/Auckland]" to "2027-04-04T09:00+12:00[Pacific/Auckland]",
            "2011-12-29T12:00-10:00[Pacific/Apia]" to "2011-12-31T09:00+14:00[Pacific/Apia]",
        )) {
            val now = ZonedDateTime.parse(start)
            val tomorrow = now.toLocalDate().plusDays(1)
            val days = listOf(tomorrow, tomorrow.plusDays(1))
            if (now.zone.id == "Pacific/Apia") {
                assertEquals(NextReminder(false, null), nextReminder(listOf(tomorrow.atTime(9, 0)), now, null))
            }
            assertEquals(NextReminder(false, ZonedDateTime.parse(expected)), nextReminder(days.map { it.atTime(9, 0) }, now, null))
        }
    }
}
