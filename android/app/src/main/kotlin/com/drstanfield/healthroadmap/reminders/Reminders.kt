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
import kotlinx.serialization.json.Json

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

    private fun saved(file: RecordFile) = runCatching { file.reminders()?.let { Json.decodeFromString<Schedule>(it) } }.getOrNull()

    internal fun restore(file: RecordFile) {
        val mode = saved(file)?.let { On(it.epoch) } ?: Off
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
        val saved = saved(file)
        val permission = delivery.permission()
        val before = view.value.mode
        val epoch = answer?.eraseEpoch ?: header
        val read = transition(transition(before, Compatible), Read(epoch))
        val next = when {
            event == TappedOff -> transition(read, TappedOff)
            read.consent != saved?.epoch -> transition(read, Erased)
            event is Asked && !event.granted && permission == Permission.Settings -> transition(read, Denied(event.attempt))
            event is Asked -> transition(read, event.copy(epoch = answer?.eraseEpoch,
                granted = event.granted && permission == Permission.Allowed && event.askedAt == epoch))
            event is TappedOn && answer != null -> transition(read, event.copy(epoch = epoch))
            else -> read
        }
        if (next.consent == null && (saved != null || event == TappedOff)) {
            if (!file.clearReminders() && file.reminders() != null) return cancel()
        }
        val restrictions = if (next is On) delivery.restrictions() else Restrictions.None
        view.value = ReminderView(next, permission, answer?.upcoming.orEmpty(), restrictions)
        if (answer == null || text == null || next.consent != answer.eraseEpoch) return cancel()
        deliver(file, answer, text, saved, permission, restore, now)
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
