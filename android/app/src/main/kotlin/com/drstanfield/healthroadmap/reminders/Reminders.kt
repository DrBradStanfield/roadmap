package com.drstanfield.healthroadmap.reminders

import com.drstanfield.healthroadmap.bridge.PhoneReminders
import com.drstanfield.healthroadmap.bridge.ReminderItem
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.reminders.ReminderEvent.*
import com.drstanfield.healthroadmap.reminders.ReminderMode.*
import java.security.MessageDigest
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZonedDateTime
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

internal class ReminderView(
    val mode: ReminderMode,
    val permission: Permission,
    val items: List<ReminderItem>,
    val restrictions: Restrictions = Restrictions.None,
) : Unprinted()

internal enum class Permission { Ask, Allowed, Settings }

internal enum class Restrictions { None, Active }

internal interface Delivery {
    fun restrictions(): Restrictions = Restrictions.None
    fun permission(): Permission
    fun cancel()
    fun replace(next: ZonedDateTime?)
    fun post()
}

class Reminders internal constructor(private val delivery: Delivery) {
    internal val view = MutableStateFlow(ReminderView(Off, Permission.Ask, emptyList()))
    private var erased = 0L

    @Serializable
    private class Pause(val paused: Schedule?)

    private fun saved(file: RecordFile): Pair<ReminderMode, Schedule?> = runCatching {
        val text = file.reminders() ?: return Off to null
        val json = Json.parseToJsonElement(text)
        if ("paused" in json.jsonObject) {
            val plan = Json.decodeFromJsonElement(Pause.serializer(), json).paused
            Paused(plan?.epoch) to plan
        } else {
            val plan = Json.decodeFromJsonElement(Schedule.serializer(), json)
            On(plan.epoch) to plan
        }
    }.getOrDefault(Off to null)

    internal fun restore(file: RecordFile) {
        val mode = saved(file).first
        view.value = ReminderView(mode, Permission.Ask, emptyList())
    }

    internal fun cancel() {
        runCatching { delivery.cancel() }
    }

    internal fun erase(count: Long) {
        if (count <= erased) return
        erased = count
        view.value = ReminderView(transition(view.value.mode, Erased), view.value.permission, emptyList())
        cancel()
    }

    internal fun refresh(file: RecordFile, count: Long, event: ReminderEvent?, answer: PhoneReminders?,
                         header: Long?, text: String?, restore: Boolean, now: ZonedDateTime = ZonedDateTime.now()) {
        erase(count)
        val (kept, saved) = saved(file)
        val permission = delivery.permission()
        val before = view.value.mode
        val epoch = answer?.eraseEpoch ?: header
        val read = when {
            before.consent == saved?.epoch -> transition(before, Read(epoch))
            before is Paused -> transition(before, TappedOff)
            else -> transition(before, Erased)
        }
        val next = when {
            event is Incompatible && read is Paused -> transition(read, Read(event.epoch))
            event is Incompatible -> transition(read, event)
            event == Compatible -> transition(read, Compatible)
            event == TappedOff -> transition(read, TappedOff)
            event is Asked && !event.granted && permission == Permission.Settings -> transition(read, Denied(event.attempt))
            event is Asked -> transition(read, event.copy(epoch = answer?.eraseEpoch,
                granted = event.granted && permission == Permission.Allowed && event.askedAt == epoch))
            event is TappedOn && answer != null -> transition(read, event.copy(epoch = epoch))
            else -> read
        }
        val restrictions = if (next is On) delivery.restrictions() else Restrictions.None
        view.value = ReminderView(next, permission, answer?.upcoming.orEmpty(), restrictions)
        if (next is Paused) {
            cancel()
            if (kept != next) {
                val pause = Pause(saved?.takeIf { it.epoch == next.consent })
                if (!file.keepReminders(Json.encodeToString(pause))) file.clearReminders()
            }
            return
        }
        if (next !is On) {
            if (kept != Off || event == TappedOff) file.clearReminders()
            return cancel()
        }
        if (answer == null || text == null) {
            if (saved == null) return
            if (kept is Paused && !file.keepReminders(Json.encodeToString(saved))) return
            if (permission == Permission.Allowed && (restore || kept is Paused)) restoreAlarm(saved, now)
            return
        }
        deliver(file, answer, text, saved, permission, restore, now)
    }

    private fun restoreAlarm(saved: Schedule, now: ZonedDateTime) {
        val times = saved.times.map { LocalDateTime.parse(it) }.filter { it.atZone(now.zone) > now }
        val due = nextReminder(times, now, saved.posted?.let { LocalDate.parse(it) })
        due.next?.let { delivery.replace(it) }
    }

    private fun deliver(file: RecordFile, answer: PhoneReminders, text: String, saved: Schedule?,
                        permission: Permission, restore: Boolean, now: ZonedDateTime) {
        val generation = MessageDigest.getInstance("SHA-256").digest(text.encodeToByteArray()).joinToString("") { "%02x".format(it) }
        val plan = schedule(answer, generation, saved, now, restore)
        val allowed = permission == Permission.Allowed
        val due = nextReminder(plan.times.map { LocalDateTime.parse(it) }, now, plan.posted?.let { LocalDate.parse(it) })
        val keep = if (allowed && due.postToday) Schedule(plan.epoch, generation, plan.times, now.toLocalDate().toString()) else plan
        if (!file.keepReminders(Json.encodeToString(keep))) {
            if (saved == null) {
                file.clearReminders()
                view.value = ReminderView(transition(view.value.mode, TappedOff), permission, answer.upcoming)
            }
            return cancel()
        }
        if (!allowed) return cancel()
        delivery.replace(due.next)
        if (due.postToday) delivery.post()
    }
}
