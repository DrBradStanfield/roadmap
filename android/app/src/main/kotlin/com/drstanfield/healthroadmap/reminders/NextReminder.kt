package com.drstanfield.healthroadmap.reminders

import java.time.LocalDate
import java.time.ZonedDateTime

internal data class NextReminder(val postToday: Boolean, val next: ZonedDateTime?)

// The engine groups fireDay dates and sends them earliest first.
internal fun nextReminder(days: List<LocalDate>, now: ZonedDateTime, lastPosted: LocalDate?): NextReminder {
    val today = now.toLocalDate()
    var post = false
    for (day in days) {
        if (day < today || (lastPosted != null && day <= lastPosted)) continue
        val alarm = day.atTime(9, 0).atZone(now.zone)
        if (alarm.toLocalDate() != day) continue
        if (alarm.isAfter(now)) return NextReminder(post, alarm)
        post = true
    }
    return NextReminder(post, null)
}
