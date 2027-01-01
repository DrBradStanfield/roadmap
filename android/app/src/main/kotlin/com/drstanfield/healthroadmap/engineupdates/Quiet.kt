package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.BuildConfig

internal enum class Input { Touch, Scroll }

internal sealed interface ListMotion {
    data class Still(val since: Long) : ListMotion
    data class Moving(val inputs: Set<Input>) : ListMotion

    fun transition(input: Input, active: Boolean, now: Long): ListMotion {
        val held = (this as? Moving)?.inputs.orEmpty()
        val next = if (active) held + input else held - input
        return if (next.isEmpty()) Still(now) else Moving(next)
    }
}

internal data class ListFacts(val motion: ListMotion, val atTop: Boolean, val cards: Set<String>) {
    fun quiet(update: Update, now: Long): Boolean = when (update) {
        Update.Requested -> true
        Update.Pending -> atTop && cards.isEmpty() && motion is ListMotion.Still && now - motion.since >= BuildConfig.UPDATE_QUIET_MILLIS
        else -> false
    }
}

internal sealed interface Cards {
    val keys: Set<String>

    data object Closed : Cards {
        override val keys = emptySet<String>()
    }

    data class Open(override val keys: Set<String>) : Cards

    fun transition(key: String, open: Boolean): Cards {
        val next = if (open) keys + key else keys - key
        return if (next.isEmpty()) Closed else Open(next)
    }
}
