package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.entry.Unprinted

sealed interface MoveResult {
    data object Saved : MoveResult
    data object NotConfirmed : MoveResult
    data object Changed : MoveResult
    sealed interface Failure : MoveResult
    data object Error : Failure
    data class Invalid(val reason: String, val message: String) : Unprinted(), Failure
}

data class Panel(val from: String, val to: String, val answers: Map<String, String> = emptyMap(), val view: MoveView = MoveView.Initial) : Unprinted()

sealed interface MoveFlow {
    val opened: Int
    data object Unasked : MoveFlow { override val opened = 0 }
    data class Calendar(val previous: MoveFlow) : MoveFlow { override val opened get() = previous.opened }
    data class Closed(override val opened: Int) : MoveFlow
    data class Open(override val opened: Int, val panel: Panel, val failure: MoveResult.Failure? = null) : MoveFlow
    data class Saving(override val opened: Int, val panel: Panel) : MoveFlow
}

sealed interface MoveEvent {
    data class Pick(val from: String, val to: String) : Unprinted(), MoveEvent
    data class Answer(val heldId: String, val keep: String) : Unprinted(), MoveEvent
    data object Press : MoveEvent
    data class Landed(val opened: Int, val outcome: MoveResult) : MoveEvent
    data object Close : MoveEvent
}

val MoveFlow.panelOrNull: Panel? get() = when (this) {
    is MoveFlow.Calendar -> previous.panelOrNull
    is MoveFlow.Open -> panel
    is MoveFlow.Saving -> panel
    else -> null
}

fun transition(state: MoveFlow, event: MoveEvent): MoveFlow = when (event) {
    is MoveEvent.Pick -> {
        val panel = state.panelOrNull
        if (panel?.from == event.from && panel.to == event.to) state
        else MoveFlow.Open(state.opened + 1, Panel(event.from, event.to))
    }
    is MoveEvent.Answer -> {
        fun Panel.answered() = copy(answers = answers + (event.heldId to event.keep))
        when (state) {
            is MoveFlow.Open -> state.copy(panel = state.panel.answered())
            is MoveFlow.Saving -> state.copy(panel = state.panel.answered())
            else -> state
        }
    }
    MoveEvent.Press -> if (state is MoveFlow.Open) MoveFlow.Saving(state.opened, state.panel) else state
    is MoveEvent.Landed -> when (val result = event.outcome) {
        MoveResult.Saved, MoveResult.NotConfirmed, MoveResult.Changed -> if (state == MoveFlow.Unasked) state else MoveFlow.Closed(state.opened)
        is MoveResult.Failure -> if (state is MoveFlow.Saving && state.opened == event.opened) MoveFlow.Open(state.opened, state.panel, result) else state
    }
    MoveEvent.Close -> if (state is MoveFlow.Open) MoveFlow.Closed(state.opened) else state
}
