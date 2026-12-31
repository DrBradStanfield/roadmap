package com.drstanfield.healthroadmap

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme

class MainActivity : ComponentActivity() {
    internal val model: RecordModel by viewModels {
        viewModelFactory { initializer { RecordModel(application, recordStore(application, intent.getBooleanExtra(SAMPLE, false))) } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val state by model.state.collectAsState()
            RoadmapTheme { RoadmapApp(state, model.tints, model::open) { model.send(HealthEvent.Back) } }
        }
    }

    internal companion object {
        const val SAMPLE = "sample"
    }
}
