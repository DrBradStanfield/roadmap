package com.drstanfield.healthroadmap.onboarding

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.recordDeleted
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Holds the first run and what is typed in it, in memory only. */
class FirstRunModel(private val store: RecordStore, private val judge: Judge = { store.questions.judge(it) }) : ViewModel() {
    // Snapshot state, not a flow: a text box needs its own text back at once, or fast typing loses letters.
    var state: FirstRun by mutableStateOf(FirstRun.Deciding)
        private set

    init {
        viewModelScope.launch {
            val found = store.state.first { it == StoreState.NoRecord || it is StoreState.Open }
            when {
                found == StoreState.NoRecord -> {
                    send(FirstRunEvent.FoundNoRecord)
                    store.state.first { it is StoreState.Open && it.record.session != null }
                    send(FirstRunEvent.Connected)
                }
                store.firstRunUnderWay() -> resume()
                else -> send(FirstRunEvent.NothingToAsk)
            }
        }
    }

    init {
        viewModelScope.launch {
            store.erasures.collect {
                send(if (store.eraser.state.value == Erase.Idle) FirstRunEvent.Erased else FirstRunEvent.ErasedHere)
            }
        }
        viewModelScope.launch {
            store.eraser.state.collect { erase ->
                if (erase.recordDeleted || state == FirstRun.WaitingForIdle) {
                    store.eraser.state.first { it == Erase.Idle }
                    send(FirstRunEvent.StartedOver)
                }
            }
        }
    }

    suspend fun welcomeUnits() = store.questions.welcomeUnits()

    fun send(event: FirstRunEvent) {
        val (next, effect) = transition(state, event)
        state = next
        if (effect != null) viewModelScope.launch { carryOut(effect, (next as? FirstRun.Asking)?.question) }
    }

    private suspend fun carryOut(effect: FirstRunEffect, question: Question?) {
        when (effect) {
            FirstRunEffect.Create -> create()
            FirstRunEffect.Resume -> resume()
            is FirstRunEffect.Ask -> when (val came = store.carryOut(effect.effect, question ?: return, judge)) {
                is EntryEvent.Saved -> (came.record ?: question.record).let { send(FirstRunEvent.Landed(store.questions.plan(it), it)) }
                else -> send(FirstRunEvent.Asked(came))
            }
            FirstRunEffect.Finish -> if (store.endFirstRun()) {
                send(FirstRunEvent.Finished)
            } else {
                question?.let { send(FirstRunEvent.Asked(EntryEvent.Failed(SharedWords.NOT_SAVED, store.open))) }
            }
        }
    }

    /** The mark comes first, so a stop between the two leaves no record without its questions. */
    private suspend fun create() {
        val made = if (store.beginFirstRun()) store.create() else SaveResult.NotSaved()
        when (made) {
            SaveResult.Saved, SaveResult.NotConfirmed -> resume()
            is SaveResult.Refused -> send(FirstRunEvent.NotStarted(made.words))
            is SaveResult.NotSaved -> send(FirstRunEvent.NotStarted(SharedWords.NOT_SAVED))
        }
    }

    /** The mark can outlive the last answer, so the record says whether anything is left to ask. */
    private suspend fun resume() {
        val record = store.state.filterIsInstance<StoreState.Open>().first().record
        val plan = store.questions.plan(record) ?: return send(FirstRunEvent.NotPlanned)
        val draft = store.questions.draft(record)
        if (store.open?.health?.erase != record.health.erase) return resume()
        if (plan.needsFlow == false && (record.session != null || record.weight != null)) {
            store.endFirstRun()
            send(FirstRunEvent.NothingToAsk)
        } else {
            send(FirstRunEvent.Planned(plan, record, draft))
        }
    }
}
