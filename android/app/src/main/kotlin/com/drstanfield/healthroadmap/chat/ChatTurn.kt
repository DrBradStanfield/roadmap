package com.drstanfield.healthroadmap.chat

internal data class ChatTurn(val phase: Phase = Phase.Idle, val turn: Long = 0) {
    enum class Phase { Idle, Sending, Streaming, Answered, Orphaned }
    sealed interface Event {
        object Send : Event
        object Stop : Event
        object Erase : Event
        data class Delta(val turn: Long) : Event
        data class Answered(val turn: Long) : Event
        data class Done(val turn: Long) : Event
        data class Failed(val turn: Long) : Event
    }

    val busy get() = phase != Phase.Idle
    val canStop get() = busy && phase != Phase.Answered
    fun shows(number: Long) = number == turn && busy && phase != Phase.Orphaned

    fun transition(event: Event): ChatTurn = when (event) {
        Event.Send -> if (busy) this else ChatTurn(Phase.Sending, turn + 1)
        Event.Stop -> if (canStop) ChatTurn(Phase.Idle, turn) else this
        Event.Erase -> if (shows(turn)) ChatTurn(Phase.Orphaned, turn) else this
        is Event.Delta -> if (phase == Phase.Sending && event.turn == turn) ChatTurn(Phase.Streaming, turn) else this
        is Event.Answered -> if (canStop && shows(event.turn)) ChatTurn(Phase.Answered, turn) else this
        is Event.Done -> if (event.turn == turn) ChatTurn(Phase.Idle, turn) else this
        is Event.Failed -> if (event.turn == turn) ChatTurn(Phase.Idle, turn) else this
    }
}
