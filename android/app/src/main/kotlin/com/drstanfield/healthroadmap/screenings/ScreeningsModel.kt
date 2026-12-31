package com.drstanfield.healthroadmap.screenings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.entry.carryOut
import com.drstanfield.healthroadmap.entry.saveOrConfirm
import com.drstanfield.healthroadmap.health.plain
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.record.problem
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/** Holds the open question or test, in memory only. */
class ScreeningsModel(private val store: RecordStore) : ViewModel() {
    var state: Screenings by mutableStateOf(Screenings.Idle())
        private set

    init {
        viewModelScope.launch { store.erasures.collect { send(ScreeningsEvent.Erased) } }
        viewModelScope.launch { store.state.collect { (it as? StoreState.Open)?.let { open -> send(ScreeningsEvent.Redrawn(open.record.health)) } } }
    }

    fun send(event: ScreeningsEvent) {
        val (next, effect) = transition(state, event)
        state = next
        if (effect != null) viewModelScope.launch { send(carryOut(effect)) }
    }

    private suspend fun carryOut(effect: ScreeningsEffect): ScreeningsEvent = when (effect) {
        is ScreeningsEffect.Save -> ScreeningsEvent.PickLanded(effect.pick, store.saveOrConfirm(effect.pick.edit, effect.pick.seen).problem)
        is ScreeningsEffect.Ask -> effect.question.run {
            ScreeningsEvent.Answered(open, store.carryOut(effect.effect, turn.revision, open.seen, { judge(this) }) { EntryEvent.Declined })
        }
        is ScreeningsEffect.SaveTest -> effect.test.run { ScreeningsEvent.Tested(this, TestEvent.Saved(store.save(edit(effect.draft), seen).problem)) }
        is ScreeningsEffect.RemoveTest -> effect.test.run {
            ScreeningsEvent.Tested(this, TestEvent.Removed(store.save(EngineEdit.ScreeningTestRetract(screening, editing?.id), seen).problem))
        }
    }

    /** The answer the record holds already is no edit. The engine's own edit door says what a number can be. */
    private suspend fun judge(question: FieldQuestion): Verdict {
        val open = question.open
        val answer = when (open.field) {
            is FormField.Number -> store.number(question.text)?.plain()
            else -> question.text.takeIf { it in open.offered || it.isEmpty() && open.field.value.isNotEmpty() }
        }
        return Verdict(null, answer != null, answer?.takeIf { it != open.field.value }?.let { Json.encodeToString(EngineEdit.serializer(), open.edit(it)) })
    }
}
