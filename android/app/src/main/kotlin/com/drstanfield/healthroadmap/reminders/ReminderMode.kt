package com.drstanfield.healthroadmap.reminders

import com.drstanfield.healthroadmap.reminders.ReminderEvent.*
import com.drstanfield.healthroadmap.reminders.ReminderMode.*

internal sealed interface ReminderMode {
    val consent: Long? get() = null
    data object Refused : ReminderMode
    data object Off : ReminderMode
    data class Asking(val attempt: Long, val epoch: Long? = null) : ReminderMode
    data class On(override val consent: Long) : ReminderMode
    data class Paused(override val consent: Long?) : ReminderMode
}

internal sealed interface ReminderEvent {
    data class Incompatible(val epoch: Long?) : ReminderEvent
    data object Compatible : ReminderEvent
    data class TappedOn(val attempt: Long, val epoch: Long? = null) : ReminderEvent
    data object TappedOff : ReminderEvent
    data class Denied(val attempt: Long) : ReminderEvent
    data class Asked(val attempt: Long, val granted: Boolean, val epoch: Long?, val askedAt: Long?, val lastRead: Long?) : ReminderEvent
    data class Read(val epoch: Long?) : ReminderEvent
    data object Erased : ReminderEvent
}

internal fun transition(mode: ReminderMode, event: ReminderEvent): ReminderMode {
    val saved = mode.consent
    return when (event) {
        Erased -> Off
        is Incompatible -> when {
            event.epoch == null -> Paused(saved)
            saved == null -> mode
            event.epoch > saved -> Paused(null)
            else -> On(saved)
        }
        Compatible -> if (mode is Paused) saved?.let(::On) ?: Off else mode
        is Read -> when {
            event.epoch == null || saved == null -> mode
            mode is On && event.epoch != saved -> Off
            event.epoch > saved -> Paused(null)
            else -> mode
        }
        TappedOff -> if (mode is Paused) Paused(null) else Off
        is TappedOn -> if (mode == Off) Asking(event.attempt, event.epoch) else mode
        is Denied -> if (mode is Asking && mode.attempt == event.attempt) Refused else mode
        is Asked -> {
            val before = event.askedAt ?: event.lastRead
            when {
                mode !is Asking || mode.attempt != event.attempt -> mode
                event.granted && event.epoch != null && before != null && before >= event.epoch -> On(event.epoch)
                else -> Off
            }
        }
    }
}
