package com.drstanfield.healthroadmap

import android.os.Build
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.core.content.ContextCompat
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.drstanfield.healthroadmap.chat.ChatPlace
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.ui.ChatTabs
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.medicines.MedicinesModel
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.AboutYouModel
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunModel
<<<<<<< ours
||||||| base
import com.drstanfield.healthroadmap.record.Erase
=======
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.record.Erase
>>>>>>> theirs
import com.drstanfield.healthroadmap.reminders.OPEN_HEALTH
import com.drstanfield.healthroadmap.screenings.ScreeningsModel
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.supplements.SupplementsModel
import com.drstanfield.healthroadmap.ui.AboutYouPage
import com.drstanfield.healthroadmap.ui.AlcoholOver
import com.drstanfield.healthroadmap.ui.EraseControls
import com.drstanfield.healthroadmap.ui.FirstRunPages
import com.drstanfield.healthroadmap.ui.LocalTour
import com.drstanfield.healthroadmap.ui.MedicineControls
import com.drstanfield.healthroadmap.ui.ReminderRow
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.ScreeningControls
import com.drstanfield.healthroadmap.ui.SupplementControls
import com.drstanfield.healthroadmap.ui.TourControls
import com.drstanfield.healthroadmap.ui.ValueControls
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.ui.reminderSwitch
import com.drstanfield.healthroadmap.values.ValuesModel

class MainActivity : ComponentActivity() {
    internal val model: RecordModel by viewModels {
        viewModelFactory { initializer { RecordModel(application, recordStore(application, intent.getBooleanExtra(SAMPLE, false))) } }
    }

    internal val firstRun: FirstRunModel by viewModels { viewModelFactory { initializer { FirstRunModel(model.store) } } }
    internal val aboutYou: AboutYouModel by viewModels { viewModelFactory { initializer { AboutYouModel(model.store) } } }

    internal val values: ValuesModel by viewModels { viewModelFactory { initializer { ValuesModel(model.store) } } }

    internal val screenings: ScreeningsModel by viewModels { viewModelFactory { initializer { ScreeningsModel(model.store) } } }

    internal val supplements: SupplementsModel by viewModels { viewModelFactory { initializer { SupplementsModel(model.store) } } }

    internal val medicines: MedicinesModel by viewModels { viewModelFactory { initializer { MedicinesModel(model.store) } } }

    internal lateinit var kept: SaveableStateRegistry
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
        enableEdgeToEdge()
        kept = SaveableStateRegistry(model.kept) { true }
        setContent { RoadmapTheme { Screens(model, values, firstRun, aboutYou, screenings, supplements, medicines, kept) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == OPEN_HEALTH && BuildConfig.CHAT_ENABLED) model.chat.go(ChatPlace.Tap.Health)
        if (intent.action != OPEN_HEALTH || firstRun.state != FirstRun.Done || aboutYou.state !is AboutYou.Showing) return
        if ((values.state !is Values.Idle && values.state !is Values.Moved) || screenings.state !is Screenings.Idle || supplements.state !is Supplements.Idle) return
        if (medicines.state != Medicines.Idle || model.store.eraser.state.value != Erase.Idle || Page.Delete in model.state.value.pages) return
        repeat(model.state.value.pages.size) { model.send(HealthEvent.Back) }
    }

    internal val dayChanged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action in calendarChanges) model.resume()
        }
    }

    override fun onPause() {
        unregisterReceiver(dayChanged)
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        val filter = IntentFilter().apply { calendarChanges.forEach { addAction(it) } }
        ContextCompat.registerReceiver(this, dayChanged, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        model.resume()
    }

    override fun onStop() {
        model.store.hidden()
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        model.kept = kept.performSave()
    }

    internal companion object {
        const val SAMPLE = "sample"
    }
}

/** The app's screens over what one activity holds. */
@Composable
internal fun Screens(model: RecordModel, values: ValuesModel, firstRun: FirstRunModel, aboutYou: AboutYouModel, screenings: ScreeningsModel, supplements: SupplementsModel, medicines: MedicinesModel, kept: SaveableStateRegistry) {
    val state by model.state.collectAsState()
    val erase by model.store.eraser.state.collectAsState()
    val toggle = reminderSwitch(model.store)
    ShareRecord(model)
<<<<<<< ours
    val health: @Composable (SaveableStateRegistry) -> Unit = { registry ->
        RoadmapApp(
            state, model.tints, ValueControls(values.state, model.words, values::pick, values::send), EraseControls(erase, model.words, model.store.eraser::send),
            ScreeningControls(screenings.state, model.words, screenings::send),
            SupplementControls(supplements.state, model.words, supplements),
            MedicineControls(medicines.state, model.words, medicines), model::figure, model::open, registry,
            aboutYou = { health ->
                AboutYouPage(health, aboutYou, model.words, model.export, { model.open(Page.Delete) }) {
                    model.store.reminders?.let { ReminderRow(it, model.words.reminderWords, toggle) }
                }
            },
            dismiss = if (aboutYou.state is AboutYou.Saving) null else aboutYou::askAboutAlcohol,
            cover = if (firstRun.state == FirstRun.Done) null else { { FirstRunPages(firstRun.state, model.words, firstRun::send, firstRun::welcomeUnits) } },
        ) { model.send(HealthEvent.Back) }
        AlcoholOver(aboutYou.state, model.words, aboutYou::send)
    }
    if (BuildConfig.CHAT_ENABLED && state is HealthState.Shown && firstRun.state == FirstRun.Done && erase == Erase.Idle) {
        ChatTabs(model.chat, model.consent, kept, health)
    } else health(kept)
||||||| base
    RoadmapApp(
        state, model.tints, ValueControls(values.state, model.words, values::pick, values::send), EraseControls(erase, model.words, model.store.eraser::send),
        ScreeningControls(screenings.state, model.words, screenings::send),
        SupplementControls(supplements.state, model.words, supplements),
        MedicineControls(medicines.state, model.words, medicines), model::figure, model::open, kept,
        aboutYou = { health ->
            AboutYouPage(health, aboutYou, model.words, model.export, { model.open(Page.Delete) }) {
                model.store.reminders?.let { ReminderRow(it, model.words.reminderWords, toggle) }
            }
        },
        dismiss = if (aboutYou.state is AboutYou.Saving) null else aboutYou::askAboutAlcohol,
        cover = if (firstRun.state == FirstRun.Done) null else { { FirstRunPages(firstRun.state, model.words, firstRun::send, firstRun::welcomeUnits) } },
    ) { model.send(HealthEvent.Back) }
    AlcoholOver(aboutYou.state, model.words, aboutYou::send)
=======
    val tour by model.store.tour.collectAsState()
    val clear = state.pages.isEmpty() && firstRun.state == FirstRun.Done && erase == Erase.Idle &&
        aboutYou.state is AboutYou.Showing && values.state is Values.Idle && medicines.state == Medicines.Idle &&
        screenings.state == Screenings.Idle() && supplements.state == Supplements.Idle()
    val controls = if (clear) TourControls(tour, model.store::tip) else LocalTour.current
    CompositionLocalProvider(LocalTour provides controls) {
        RoadmapApp(
            state, model.tints, ValueControls(values.state, model.words, values::pick, values::send), EraseControls(erase, model.words, model.store.eraser::send),
            ScreeningControls(screenings.state, model.words, screenings::send),
            SupplementControls(supplements.state, model.words, supplements),
            MedicineControls(medicines.state, model.words, medicines), model::figure, model::open, kept,
            aboutYou = { health ->
                AboutYouPage(health, aboutYou, model.words, model.export, { model.open(Page.Delete) }) {
                    model.store.reminders?.let { ReminderRow(it, model.words.reminderWords, toggle) }
                }
            },
            dismiss = if (aboutYou.state is AboutYou.Saving) null else aboutYou::askAboutAlcohol,
            cover = if (firstRun.state == FirstRun.Done) null else { { FirstRunPages(firstRun.state, model.words, firstRun::send, firstRun::welcomeUnits) } },
        ) { model.send(HealthEvent.Back) }
    }
    AlcoholOver(aboutYou.state, model.words, aboutYou::send)
>>>>>>> theirs
}

internal val calendarChanges = setOf(Intent.ACTION_DATE_CHANGED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)
