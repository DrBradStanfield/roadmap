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
import com.drstanfield.healthroadmap.onboarding.AboutYouModel
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunModel
import com.drstanfield.healthroadmap.ui.AboutYouPage
import com.drstanfield.healthroadmap.ui.FirstRunPages
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.ValueControls
import com.drstanfield.healthroadmap.values.ValuesModel

class MainActivity : ComponentActivity() {
    internal val model: RecordModel by viewModels {
        viewModelFactory { initializer { RecordModel(application, recordStore(application, intent.getBooleanExtra(SAMPLE, false))) } }
    }

    internal val firstRun: FirstRunModel by viewModels { viewModelFactory { initializer { FirstRunModel(model.store) } } }
    internal val aboutYou: AboutYouModel by viewModels { viewModelFactory { initializer { AboutYouModel(model.store) } } }

    internal val values: ValuesModel by viewModels { viewModelFactory { initializer { ValuesModel(model.store) } } }

    private lateinit var kept: SaveableStateRegistry

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        kept = SaveableStateRegistry(model.kept) { true }
        setContent {
            val state by model.state.collectAsState()
            RoadmapTheme {
                RoadmapApp(
                    state, model.tints, ValueControls(values.state, model.words, values::send), model::open, kept,
                    aboutYou = { AboutYouPage(it, aboutYou, model.words) },
                    cover = if (firstRun.state == FirstRun.Done) null else { { FirstRunPages(firstRun.state, model.words, firstRun::send) } },
                ) { model.send(HealthEvent.Back) }
            }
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
