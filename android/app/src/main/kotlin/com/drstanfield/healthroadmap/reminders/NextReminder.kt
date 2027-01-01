package com.drstanfield.healthroadmap.reminders

import com.drstanfield.healthroadmap.bridge.PhoneReminders
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZonedDateTime
import kotlinx.serialization.Serializable

internal data class NextReminder(val postToday: Boolean, val next: ZonedDateTime?)

internal fun nextReminder(times: List<LocalDateTime>, now: ZonedDateTime, lastPosted: LocalDate?): NextReminder {
    val today = now.toLocalDate()
    val last = lastPosted?.takeUnless { it > today }
    var post = false
    for (time in times) {
        val day = time.toLocalDate()
        if (last != null && day <= last) continue
        val alarm = time.atZone(now.zone)
        if (alarm.toLocalDate() != day) continue
        if (alarm.isAfter(now)) {
            if (post && day == today) continue
            return NextReminder(post, alarm)
        }
        post = true
    }
    return NextReminder(post, null)
}

@Serializable
internal class Schedule(val epoch: Long, val generation: String, val times: List<String>, val posted: String?)

internal fun schedule(answer: PhoneReminders, generation: String, saved: Schedule?, now: ZonedDateTime, restore: Boolean): Schedule {
    val today = now.toLocalDate()
    val fresh = answer.notifications.mapNotNull {
        val hour = it.hour?.takeIf { hour -> hour in 0L..23L } ?: return@mapNotNull null
        LocalDate.parse(it.fireDay).atTime(hour.toInt(), 0)
    }
    val same = saved?.takeIf { it.generation == generation && it.epoch == answer.eraseEpoch }
    val prior = same?.times.orEmpty().map { LocalDateTime.parse(it) }
    // A fresh engine answer starts today, so it cannot tell us what the phone missed.
    val last = when {
        saved == null && fresh.firstOrNull()?.hour?.let { now.hour >= it } == true -> today
        else -> saved?.posted?.let { LocalDate.parse(it) }?.takeUnless { it > today }
    }
    val pending = prior.filter { last == null || it.toLocalDate() > last }
    val times = if (restore && pending.any { it.toLocalDate() > today }) pending
        else (pending.filter { it.toLocalDate() <= today } + fresh).distinct().sorted()
    return Schedule(answer.eraseEpoch, generation, times.map { it.toString() }, last?.toString())
}
