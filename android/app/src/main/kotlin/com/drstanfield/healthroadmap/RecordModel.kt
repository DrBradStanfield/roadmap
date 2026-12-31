package com.drstanfield.healthroadmap

import android.app.Application
import android.content.res.AssetManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.RecordReader
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.on
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class RecordModel(application: Application) : AndroidViewModel(application) {
    private val shown = MutableStateFlow<HealthState>(HealthState.Loading)
    val state: StateFlow<HealthState> = shown.asStateFlow()
    val tints: RowTints = RowTints.read(application.assets.text("shared-constants.json"))
    private var reader: RecordReader? = null

    init {
        viewModelScope.launch {
            val opened = withContext(Dispatchers.IO) {
                runCatching { RecordReader.open(application.assets, application.assets.text("sample-record.json")) }.getOrNull()
            }
            reader = opened
            send(opened?.health()?.let(HealthEvent::Drawn) ?: HealthEvent.NotDrawn)
        }
    }

    fun send(event: HealthEvent) = shown.update { it.on(event) }

    fun open(page: Page) {
        send(HealthEvent.Opened(page))
        viewModelScope.launch { read(page)?.let { send(HealthEvent.PageRead(it)) } }
    }

    private suspend fun read(page: Page): Page? {
        val reader = reader ?: return null
        val health = (state.value as? HealthState.Shown)?.health ?: return null
        return when (page) {
            is Page.Measure -> page.copy(read = Load.of(reader.measure(page.row, health.screen)))
            is Page.Guide -> page.copy(read = Load.of(reader.guide(page.link)))
            is Page.Question -> page.copy(guide = reader.guideFor(page.card))
        }
    }

    override fun onCleared() {
        reader?.close()
    }

    private fun AssetManager.text(name: String): String = open(name).use { it.readBytes().decodeToString() }
}
