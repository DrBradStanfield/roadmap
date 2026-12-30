package com.drstanfield.healthroadmap

import android.app.Application
import android.content.res.AssetManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EngineResult
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed interface RecordState {
    data object Loading : RecordState
    data class Ready(val version: String, val topics: List<String>, val rows: List<String>) : RecordState
    data object Failed : RecordState
}

class RecordModel(application: Application) : AndroidViewModel(application) {
    private val shown = MutableStateFlow<RecordState>(RecordState.Loading)
    val state: StateFlow<RecordState> = shown.asStateFlow()

    init {
        viewModelScope.launch { shown.value = withContext(Dispatchers.IO) { drawSample(application.assets) } }
    }

    private suspend fun drawSample(assets: AssetManager): RecordState {
        val host = runCatching { EngineHost.open(assets) }.getOrElse { return RecordState.Failed }
        return host.use {
            val record = runCatching { assets.open("sample-record.json").use { it.readBytes().decodeToString() } }.getOrNull()
                ?: return RecordState.Ready(host.version, emptyList(), emptyList())
            when (val answer = EngineClient(host, "android").screen(record, Instant.now())) {
                is EngineResult.Answer -> with(answer.value.myData) {
                    RecordState.Ready(host.version, topicLabels.orEmpty().map { it.title }, (vitals + bloodTests + labTests.orEmpty()).map { it.label })
                }
                else -> RecordState.Failed
            }
        }
    }
}
