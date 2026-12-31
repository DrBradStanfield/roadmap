package com.drstanfield.healthroadmap.medicines

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.problem
import kotlinx.coroutines.launch

/** Holds the open sheet and what is picked in it, in memory only. */
class MedicinesModel(private val store: RecordStore) : ViewModel() {
    var state: Medicines by mutableStateOf(Medicines.Idle)
        private set

    init {
        viewModelScope.launch { store.erasures.collect { send(MedicinesEvent.Erased) } }
    }

    fun send(event: MedicinesEvent) {
        val (next, ask) = transition(state, event)
        state = next
        if (ask != null) viewModelScope.launch { send(MedicinesEvent.Asked(ask.sheet.opened, answer(ask))) }
    }

    fun open(key: String) {
        val record = store.open ?: return
        val row = record.health.screen.myData.medicines.orEmpty().find { it.key == key } ?: return
        send(MedicinesEvent.Opened(MedicineSheet(OpenMedicine(row, record.seen))))
    }

    private suspend fun answer(ask: MedicineAsk): EntryEvent = ask.sheet.run {
        if (ask.effect != EntryEffect.SaveAnswer) return EntryEvent.Answered(turn.revision, store.medicines.judge(this))
        store.save(opened.seen) { store.medicines.editOf(this, it.health) }.problem?.let { EntryEvent.Failed(it, null) } ?: EntryEvent.Saved(null)
    }
}
