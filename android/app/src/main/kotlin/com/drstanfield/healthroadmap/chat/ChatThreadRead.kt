package com.drstanfield.healthroadmap.chat

internal sealed class ChatThreadRead {
    abstract val attempt: Long
    data class Ready(override val attempt: Long = 0) : ChatThreadRead()
    data class Loading(val id: String, override val attempt: Long) : ChatThreadRead()
    data class Failed(val id: String, override val attempt: Long) : ChatThreadRead()

    sealed interface Event {
        data class Open(val id: String) : Event
        data class Loaded(val attempt: Long) : Event
        data class Unreadable(val attempt: Long) : Event
        object Leave : Event
    }

    val canAsk get() = this is Ready

    fun transition(event: Event): ChatThreadRead = when (event) {
        is Event.Open -> Loading(event.id, attempt + 1)
        Event.Leave -> Ready(attempt + 1)
        is Event.Loaded -> if (this is Loading && attempt == event.attempt) Ready(attempt) else this
        is Event.Unreadable -> if (this is Loading && attempt == event.attempt) Failed(id, attempt) else this
    }
}
