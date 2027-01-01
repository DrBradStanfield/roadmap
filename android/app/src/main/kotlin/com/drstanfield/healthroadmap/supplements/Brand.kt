package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.entry.Unprinted

internal sealed interface Brand {
    data object Reading : Brand
    data class Editing(val text: String, val words: String? = null) : Unprinted(), Brand
    data class Saving(val text: String) : Unprinted(), Brand
    data class Opening(val save: Saving) : Unprinted(), Brand

    val pending: Saving? get() = if (this is Opening) save else this as? Saving

    sealed interface Event {
        data class Typed(val text: String) : Unprinted(), Event
        data object Leave : Event
        data object Dose : Event
        data object Saved : Event
        data class Failed(val words: String) : Unprinted(), Event
        data object Read : Event
    }

    enum class Effect { Save, Open }

    fun transition(event: Event, saved: String): Pair<Brand, Effect?> {
        val saving = pending
        if (saving != null) return when (event) {
            Event.Dose -> Opening(saving) to null
            Event.Saved -> Reading to if (this is Opening) Effect.Open else null
            is Event.Failed -> Editing(saving.text, event.words) to null
            else -> this to null
        }
        val draft = this as? Editing
        return when (event) {
            is Event.Typed -> Editing(event.text) to null
            Event.Read -> (draft?.copy(words = null) ?: this) to null
            Event.Leave, Event.Dose -> when {
                draft?.words != null -> this to null
                draft == null || draft.text == saved -> Reading to if (event == Event.Dose) Effect.Open else null
                event == Event.Dose -> Opening(Saving(draft.text)) to Effect.Save
                else -> Saving(draft.text) to Effect.Save
            }
            else -> this to null
        }
    }
}
