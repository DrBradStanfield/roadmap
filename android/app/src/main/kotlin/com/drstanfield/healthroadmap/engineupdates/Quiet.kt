package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.chat.ChatPlace
import com.drstanfield.healthroadmap.chat.ChatState
import com.drstanfield.healthroadmap.chat.HistoryList
import com.drstanfield.healthroadmap.chat.Sharing
import com.drstanfield.healthroadmap.chat.Tail
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.healthconnect.LiveState
import com.drstanfield.healthroadmap.record.Original
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.upload.Door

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

internal sealed interface Swap {
    data object Wait : Swap
    data object InPlace : Swap
    data object Restart : Swap
}

internal data class SwapFacts(
    val door: Door = Door.Outside,
    val chat: ChatState? = null,
    val consent: Sharing? = null,
    val connection: CloudStep.Connection? = null,
    val signIns: Collection<SignInState> = emptyList(),
    val originals: Collection<Original> = emptyList(),
    val live: LiveState? = null,
    val pages: List<Page> = emptyList(),
    val erase: Erase = Erase.Idle,
    val linked: Boolean = false,
    val status: String? = null,
    val attempt: Boolean = false,
    val exported: Boolean = false,
    val firstConnect: Boolean = false,
    val counted: Boolean = false,
    val pending: Boolean = false,
    val checking: Boolean = false,
    val chatErase: Boolean = false,
    val inbox: Boolean = false,
) : Unprinted() {
    fun decision(): Swap {
        if (!clear()) return Swap.Wait
        if (!linked && connection?.provider == null && connection?.session == null) return Swap.InPlace
        if (!linked || connection?.provider == null || connection.session == null) return Swap.Wait
        if (connection.firstConnect || firstConnect || attempt || exported || !counted || status != "synced") return Swap.Wait
        return Swap.Restart
    }

    private fun clear(): Boolean {
        if (inbox || door != Door.Outside || erase != Erase.Idle || checking || pending || chatErase) return false
        if (signIns.any { it != SignInState.None && it !is SignInState.Failed }) return false
        if (originals.any { it == Original.Loading || it is Original.Showing }) return false
        if (live is LiveState.Requesting || pages.isNotEmpty()) return false
        return chat == null || with(chat) {
            place == ChatPlace.Health && consent !is Sharing.Checking && draft.text.isEmpty() && canAsk && tail == Tail.Empty &&
                unsaved.isEmpty() && undeleted.isEmpty() && edits.banners.isEmpty() &&
                (history as? HistoryList.Loaded)?.deleting.orEmpty().isEmpty()
        }
    }
}

internal data class ListFacts(val motion: ListMotion, val atTop: Boolean, val cards: Set<String>) {
    fun quiet(update: Update, now: Long, work: SwapFacts = SwapFacts()): Boolean = work.decision() != Swap.Wait && when (update) {
        is Update.Requested -> now < update.until && motion is ListMotion.Still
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
