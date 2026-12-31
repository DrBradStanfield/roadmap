package com.drstanfield.healthroadmap.chat

internal enum class ChatFollow {
    Following, Reading;

    enum class Move { Up, Down, None }
    sealed interface Event {
        object ToLatest : Event
        data class Moved(val move: Move, val fromEnd: Double) : Event
    }

    fun transition(event: Event) = when (event) {
        Event.ToLatest -> Following
        is Event.Moved -> when {
            event.fromEnd <= 1 -> Following
            event.move == Move.Up -> Reading
            event.move == Move.Down && event.fromEnd < 100 -> Following
            else -> this
        }
    }
}
