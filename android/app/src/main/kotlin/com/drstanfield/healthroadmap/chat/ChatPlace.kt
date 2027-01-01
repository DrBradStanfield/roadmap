package com.drstanfield.healthroadmap.chat

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

internal sealed interface ChatPlace {
    object Health : ChatPlace
    object Conversation : ChatPlace
    object Menu : ChatPlace
    object History : ChatPlace

    enum class Tap { Health, Chat, Menu, History }

    fun transition(tap: Tap): ChatPlace = when (tap) {
        Tap.Health -> Health
        Tap.Chat -> Conversation
        Tap.Menu -> if (this == Conversation) Menu else this
        Tap.History -> if (this == Conversation) History else this
    }
}

internal sealed interface Sharing {
    data class Checking(val action: Action) : Sharing
    object Ask : Sharing
    object Agreed : Sharing
    data class Failed(val action: Action) : Sharing

    enum class Action { Read, Agree, Withdraw }

    fun transition(action: Action): Sharing = when (this) {
        Ask -> if (action == Action.Agree) Checking(action) else this
        Agreed -> if (action == Action.Withdraw) Checking(action) else this
        is Failed -> if (action == this.action) Checking(action) else this
        is Checking -> this
    }

    fun completed(result: Result<Boolean>): Sharing = if (this is Checking)
        result.fold({ if (it) Agreed else Ask }, { Failed(action) }) else this
}

internal class ChatConsent(private val files: ChatFiles) {
    private val scope = CoroutineScope(Dispatchers.IO)
    private val held = MutableStateFlow<Sharing>(Sharing.Checking(Sharing.Action.Read))
    val state = held.asStateFlow()

    init { run(Sharing.Action.Read) }

    fun change(action: Sharing.Action) {
        val next = held.value.transition(action)
        if (next == held.value) return
        held.value = next
        run(action)
    }

    private fun run(action: Sharing.Action) {
        scope.launch {
            val result = runCatching {
                when (action) {
                    Sharing.Action.Read -> files.agreed()
                    Sharing.Action.Agree -> { files.agree(); true }
                    Sharing.Action.Withdraw -> { files.withdraw(); false }
                }
            }
            held.value = held.value.completed(result)
        }
    }
}
