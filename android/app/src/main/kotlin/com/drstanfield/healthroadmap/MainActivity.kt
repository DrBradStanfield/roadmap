package com.drstanfield.healthroadmap

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme

class MainActivity : ComponentActivity() {
    internal val model: RecordModel by viewModels {
        viewModelFactory { initializer { RecordModel(application, recordStore(application, intent.getBooleanExtra(SAMPLE, false))) } }
    }

    private lateinit var kept: SaveableStateRegistry

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        kept = SaveableStateRegistry(model.kept) { true }
        setContent {
            val state by model.state.collectAsState()
            RoadmapTheme { RoadmapApp(state, model.tints, model::open, kept) { model.send(HealthEvent.Back) } }
        }
    }

    override fun onResume() {
        super.onResume()
        model.resume()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        model.kept = kept.performSave()
    }

    internal companion object {
        const val SAMPLE = "sample"
    }
}
