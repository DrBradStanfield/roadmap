package com.drstanfield.healthroadmap.reminders

import com.drstanfield.healthroadmap.reminders.ReminderEffect.*
import com.drstanfield.healthroadmap.reminders.ReminderEvent.*
import com.drstanfield.healthroadmap.reminders.ReminderMode.*

internal sealed interface ReminderMode {
    val consent: Long? get() = null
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
    data class Asked(val attempt: Long, val granted: Boolean, val epoch: Long?, val askedAt: Long?, val lastRead: Long?) : ReminderEvent
    data class Read(val epoch: Long?) : ReminderEvent
    data object Erased : ReminderEvent
}

internal sealed interface ReminderEffect {
    data class AskPermission(val attempt: Long) : ReminderEffect
    data class ResnapshotAndAsk(val attempt: Long) : ReminderEffect
    data object Refresh : ReminderEffect
}

internal fun transition(mode: ReminderMode, event: ReminderEvent): Pair<ReminderMode, ReminderEffect?> {
    val saved = mode.consent
    val same = mode to null
    return when (event) {
        Erased -> Off to null
        is Incompatible -> when {
            event.epoch == null -> Paused(saved) to null
            saved == null -> same
            event.epoch > saved -> Paused(null) to null
            else -> On(saved) to null
        }
        Compatible -> if (mode is Paused) (saved?.let(::On) ?: Off) to null else same
        is Read -> when {
            event.epoch == null || saved == null -> same
            mode is On && event.epoch != saved -> Off to null
            event.epoch > saved -> Paused(null) to null
            else -> same
        }
        TappedOff -> when (mode) {
            Off -> same
            is Paused -> Paused(null) to Refresh
            else -> Off to Refresh
        }
        is TappedOn -> when (mode) {
            Off -> Asking(event.attempt, event.epoch) to ResnapshotAndAsk(event.attempt)
            is On -> mode to AskPermission(event.attempt)
            else -> same
        }
        is Asked -> {
            val before = event.askedAt ?: event.lastRead
            when {
                mode is On -> mode to Refresh
                mode !is Asking || mode.attempt != event.attempt -> same
                event.granted && event.epoch != null && before != null && before >= event.epoch -> On(event.epoch) to Refresh
                else -> Off to Refresh
            }
        }
    }
}
