package com.drstanfield.healthroadmap

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.on
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseOutcome
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.ui.SyncEvent
import com.drstanfield.healthroadmap.ui.SyncSheet
import com.drstanfield.healthroadmap.ui.transition
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class RecordModel(application: Application, internal val store: RecordStore) : ViewModel() {
    internal var sheet by mutableStateOf<SyncSheet>(SyncSheet.Closed)
        private set

    internal fun sync(event: SyncEvent) {
        sheet = transition(sheet, event)
    }

    private val shown = MutableStateFlow<HealthState>(HealthState.Loading)
    val state: StateFlow<HealthState> = shown.asStateFlow()
    private val shared = application.assets.open("shared-constants.json").use { it.readBytes().decodeToString() }
    val tints: RowTints = RowTints.read(shared)
    val words: QuestionWords = QuestionWords.read(shared)

    /** Scroll and open cards for the activity's next life. They stay in memory: Android's own saved state goes outside the app. */
    var kept: Map<String, List<Any?>> = emptyMap()

    init {
        viewModelScope.launch {
            store.state.collect { next ->
                val before = (state.value as? HealthState.Shown)?.health
                send(HealthEvent.Stored(next))
                if ((next as? StoreState.Open)?.record?.health !== before) state.value.pages.forEach(::read)
            }
        }
    }

    init {
        viewModelScope.launch {
            store.erasures.collect {
                send(HealthEvent.Erased)
                kept = emptyMap()
            }
        }
        viewModelScope.launch { store.eraser.state.collect { if (it == Erase.Finished(EraseOutcome.Deleted)) send(HealthEvent.Deleted) } }
    }

    fun send(event: HealthEvent) = shown.update { it.on(event) }

    fun resume() {
        viewModelScope.launch { store.resume() }
    }

    fun open(page: Page) {
        send(HealthEvent.Opened(page))
        read(page)
    }

    suspend fun figure(key: LibraryFigureKey): Figure? = (store.state.value as? StoreState.Open)?.record?.let { store.reader(it).figure(key) }

    private fun read(page: Page) {
        val record = (store.state.value as? StoreState.Open)?.record ?: return
        val reader = store.reader(record)
        viewModelScope.launch {
            val read = when (page) {
                is Page.Measure -> page.copy(read = Load.of(reader.measure(page.row)))
                is Page.Guide -> page.copy(read = Load.of(reader.guide(page.link, page.view)))
                is Page.Question -> page.copy(guide = reader.guideFor(page.card))
                is Page.Screening -> page.copy(seen = record.seen)
                Page.AboutYou, Page.Delete -> page
            }
            send(HealthEvent.PageRead(read, record.health))
        }
    }
}
