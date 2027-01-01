package com.drstanfield.healthroadmap

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import com.drstanfield.healthroadmap.record.SaveFeedback
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import com.drstanfield.healthroadmap.engineupdates.SwapFacts
import com.drstanfield.healthroadmap.upload.Door
import com.drstanfield.healthroadmap.upload.LocalUploads
import com.drstanfield.healthroadmap.upload.UploadSheet
import com.drstanfield.healthroadmap.ui.restoreConsent
import com.drstanfield.healthroadmap.ui.saveConsent
import android.content.ComponentName
import android.os.Process
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import kotlinx.coroutines.Job
import android.os.Build
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.os.Bundle
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import com.drstanfield.healthroadmap.healthconnect.openHealth
import com.drstanfield.healthroadmap.ui.LiveControls
import com.drstanfield.healthroadmap.ui.LocalLive
import androidx.compose.runtime.DisposableEffect
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.LifecycleEventObserver
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.healthconnect.Grants
import com.drstanfield.healthroadmap.healthconnect.LiveModel
import com.drstanfield.healthroadmap.healthconnect.LiveState
import com.drstanfield.healthroadmap.healthconnect.Ticket
import com.drstanfield.healthroadmap.healthconnect.granted
import com.drstanfield.healthroadmap.healthconnect.permissions
import com.drstanfield.healthroadmap.record.erasures
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.initializer
import com.drstanfield.healthroadmap.engineupdates.Update
import com.drstanfield.healthroadmap.onboarding.Tour
import com.drstanfield.healthroadmap.ui.ListWatch
import com.drstanfield.healthroadmap.ui.LocalListWatch
import com.drstanfield.healthroadmap.ui.LocalPhoneWords
import com.drstanfield.healthroadmap.ui.LocalRefresh
import com.drstanfield.healthroadmap.ui.Waiting
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.lifecycle.viewmodel.viewModelFactory
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.chat.ChatPlace
import com.drstanfield.healthroadmap.health.HealthEvent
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
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.reminders.OPEN_HEALTH
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.screenings.ScreeningsModel
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.supplements.SupplementsModel
import com.drstanfield.healthroadmap.ui.AboutYouPage
import com.drstanfield.healthroadmap.ui.AlcoholOver
import com.drstanfield.healthroadmap.ui.EraseControls
import com.drstanfield.healthroadmap.ui.FirstRunPages
import com.drstanfield.healthroadmap.ui.InboxSheets
import com.drstanfield.healthroadmap.ui.LocalInbox
import com.drstanfield.healthroadmap.ui.LocalPrompts
import com.drstanfield.healthroadmap.ui.quietForPrompts
import com.drstanfield.healthroadmap.ui.LocalTour
import com.drstanfield.healthroadmap.ui.MedicineControls
import com.drstanfield.healthroadmap.ui.ReminderRow
import com.drstanfield.healthroadmap.ui.RoadmapApp
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.ScreeningControls
import com.drstanfield.healthroadmap.ui.SupplementControls
import com.drstanfield.healthroadmap.ui.TourControls
import com.drstanfield.healthroadmap.ui.SyncHost
import com.drstanfield.healthroadmap.ui.ValueControls
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.ui.reminderSwitch
import com.drstanfield.healthroadmap.values.ValuesModel

open class MainActivity : ComponentActivity() {
    internal open fun openStore() = recordStore(application, intent.getBooleanExtra(SAMPLE, false))

    internal val model: RecordModel by viewModels {
        viewModelFactory { initializer { RecordModel(application, openStore()) } }
    }

    internal val firstRun: FirstRunModel by viewModels { viewModelFactory { initializer { FirstRunModel(model.store) } } }
    internal val aboutYou: AboutYouModel by viewModels { viewModelFactory { initializer { AboutYouModel(model.store) } } }

    internal val values: ValuesModel by viewModels { viewModelFactory { initializer { ValuesModel(model.store) } } }

    internal val screenings: ScreeningsModel by viewModels { viewModelFactory { initializer { ScreeningsModel(model.store) } } }

    internal val supplements: SupplementsModel by viewModels { viewModelFactory { initializer { SupplementsModel(model.store) } } }

    internal val medicines: MedicinesModel by viewModels { viewModelFactory { initializer { MedicinesModel(model.store) } } }

    private val listWatch = ListWatch()
    private val liveModel = viewModels<LiveModel> {
        viewModelFactory { initializer {
            val store = model.store
            LiveModel(checkNotNull(store.live), store.erasures, { store.eraser.generation.value }, store.eraser::accepts)
        } }
    }

    internal val live by liveModel

    private fun sheet(ticket: Ticket): ActivityResultLauncher<Set<String>> {
        var registered: ActivityResultLauncher<Set<String>>? = null
        val launcher = activityResultRegistry.register(
            ticket.key, PermissionController.createRequestPermissionResultContract(),
        ) { answer ->
            registered?.unregister()
            live.answer(ticket, granted(answer))
            if (lifecycle.currentState == Lifecycle.State.RESUMED) live.resume()
        }
        // Registration can deliver a pending result synchronously after rotation.
        registered = launcher
        if ((live.state.value as? LiveState.Requesting)?.ticket != ticket) launcher.unregister()
        return launcher
    }

    internal fun connect(wanted: Grants = permissions.keys) {
        if (model.store.live == null) return
        live.connect(wanted) { ticket ->
            val launcher = sheet(ticket)
            try {
                launcher.launch(ticket.wanted.mapTo(mutableSetOf()) { permissions.getValue(it) })
            } catch (error: Exception) {
                launcher.unregister()
                throw error
            }
        }
    }

    @Composable
    private fun ObserveHealth() {
        val state by model.state.collectAsState()
        if (state is HealthState.Shown && (state.pages.isEmpty() || state.pages.last() is Page.Fitness || state.pages.last() == Page.AboutYou) && firstRun.state == FirstRun.Done) {
            DisposableEffect(live) {
                val observer = LifecycleEventObserver { _, event ->
                    if (event == Lifecycle.Event.ON_RESUME) live.resume()
                    if (event == Lifecycle.Event.ON_STOP && !isChangingConfigurations) live.leave()
                }
                lifecycle.addObserver(observer)
                onDispose {
                    lifecycle.removeObserver(observer)
                    if (!isChangingConfigurations) live.leave()
                }
            }
        }
    }

    internal lateinit var kept: SaveableStateRegistry
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
        enableEdgeToEdge()
        if (model.store.signIns != null) {
            lifecycle.addObserver(model.store.network)
            restoreConsent(model, savedInstanceState)
        }
        kept = SaveableStateRegistry(model.kept) { true }
        if (model.store.updater != null) {
            windows.add(this)
            lifecycleScope.launch {
                repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    withContext(Dispatchers.IO) { model.store.foreground(this@MainActivity::restart, this@MainActivity::quiet) }
                }
            }
        }
        if (model.store.live != null) (live.state.value as? LiveState.Requesting)?.let { sheet(it.ticket) }
        setContent {
            val controls = model.fitness?.let { LiveControls(it, live, model.words.reminderWords.openSettings, ::connect) { reason -> openHealth(reason) } }
            CompositionLocalProvider(
                LocalLive provides controls,
                LocalListWatch provides listWatch.takeIf { model.store.updater != null },
            ) {
                RoadmapTheme {
                    Screens(model, values, firstRun, aboutYou, screenings, supplements, medicines, kept) {
                        if (controls != null) ObserveHealth()
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        windows.remove(this)
        super.onDestroy()
    }

    private fun restart(job: Job) {
        if (lifecycle.currentState != Lifecycle.State.RESUMED || !hasWindowFocus()) return
        if (windows.singleOrNull() !== this || !job.isActive) return
        startActivity(Intent.makeRestartActivityTask(ComponentName(this, MainActivity::class.java)))
        Process.killProcess(Process.myPid())
    }

    private fun quiet(store: SwapFacts): Boolean {
        if (windows.singleOrNull() !== this) return false
        val screen = model.state.value as? HealthState.Shown ?: return false
        val idle = values.state as? Values.Idle ?: return false
        val tour = model.store.tour.value
        if (!hasWindowFocus() || ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) != false) return false
        if (firstRun.state != FirstRun.Done || tour != Tour.New && tour != Tour.Done) return false
        if (idle.words != null || aboutYou.state != AboutYou.Showing() || model.export.state != Export.Idle) return false
        if (screenings.state != Screenings.Idle() || !supplements.idle || medicines.state != Medicines.Idle) return false
        val work = store.copy(
            pages = screen.pages,
            live = model.store.live?.let { live.state.value },
            door = (model.uploads ?: model.inboxEntry)?.door ?: Door.Outside,
            chat = if (BuildConfig.CHAT_ENABLED) model.chat.state.value else null,
            consent = if (BuildConfig.CHAT_ENABLED) model.consent.state.value else null,
        )
        val mode = model.store.updater?.state?.value ?: return false
        return listWatch.quiet(mode.uncovered, work)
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
            if (intent.action !in calendarChanges) return
            model.resume(checkInbox = false)
            if (liveModel.isInitialized() && live.state.value != LiveState.Away) live.refresh()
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
        model.saveConsent(outState)
        model.kept = kept.performSave()
    }

    internal companion object {
        private val windows = mutableSetOf<MainActivity>()
        const val SAMPLE = "sample"
    }
}

/** The app's screens over what one activity holds. */
@Composable
internal fun Screens(model: RecordModel, values: ValuesModel, firstRun: FirstRunModel, aboutYou: AboutYouModel, screenings: ScreeningsModel, supplements: SupplementsModel, medicines: MedicinesModel, kept: SaveableStateRegistry, observe: @Composable () -> Unit = {}) {
    val touch = LocalHapticFeedback.current
    LaunchedEffect(model.store, touch) {
        model.store.feedback.collect {
            touch.performHapticFeedback(if (it == SaveFeedback.Tick) HapticFeedbackType.SegmentTick else HapticFeedbackType.Confirm)
        }
    }
    val loop = model.store.updater
    val mode = loop?.state?.collectAsState()?.value
    if (mode == Update.Frozen || mode == Update.Retired) {
        Waiting()
        return
    }
    val state by model.state.collectAsState()
    val erase by model.store.eraser.state.collectAsState()
    val toggle = reminderSwitch(model.store)
    ShareRecord(model)
    val tour by model.store.tour.collectAsState()
    val clear = firstRun.state == FirstRun.Done && erase == Erase.Idle &&
        aboutYou.state is AboutYou.Showing && values.state is Values.Idle && medicines.state == Medicines.Idle &&
        screenings.state == Screenings.Idle() && supplements.idle
    val quiet = clear && quietForPrompts(state.pages, model.sheet, tour, values.state, aboutYou.state) &&
        model.export.state == Export.Idle && (model.uploads?.door ?: Door.Outside) == Door.Outside
    val controls = if (clear && state.pages.isEmpty()) TourControls(tour, model.store::tip) else LocalTour.current
    val health: @Composable (SaveableStateRegistry) -> Unit = { registry ->
        observe()
        CompositionLocalProvider(
            LocalInbox provides model.inboxEntry,
            LocalPrompts provides model.store.takeIf { quiet && model.store.inbox?.review == null && model.store.inbox?.view?.ask != true },
            LocalTour provides controls,
            LocalRefresh provides model.takeIf { loop != null || it.store.live != null || it.store.syncPage != null },
            LocalOriginals provides model.store, LocalUploads provides model.uploads, LocalSaveableStateRegistry provides registry,
        ) {
            RoadmapApp(
                state, model.tints, ValueControls(values.state, model.words, values::pick, values::send), EraseControls(erase, model.words, model.store.eraser::send),
                ScreeningControls(screenings.state, model.words, screenings::send),
                SupplementControls(supplements.state, model.words, supplements),
                MedicineControls(medicines.state, model.words, medicines), model::figure, model::open, registry,
                drawn = model.store.afterDraw(LocalView.current),
                aboutYou = { health ->
                    AboutYouPage(health, aboutYou, model.words, model.export, { model.open(Page.Delete) }) {
                        model.store.reminders?.let { ReminderRow(it, model.words.reminderWords, toggle) }
                        LocalLive.current?.Settings()
                    }
                },
                dismiss = if (aboutYou.state is AboutYou.Saving) null else aboutYou::askAboutAlcohol,
                cover = if (firstRun.state == FirstRun.Done) null else { { FirstRunPages(firstRun.state, model.words, firstRun::send, firstRun::welcomeUnits) } },
            ) { model.send(HealthEvent.Back) }
            model.uploads?.let { UploadSheet(it) }
        }
        AlcoholOver(aboutYou.state, aboutYou::send)
    }
    SyncHost(model, firstRun.state) {
        val tabs = BuildConfig.CHAT_ENABLED && state is HealthState.Shown && firstRun.state == FirstRun.Done && erase == Erase.Idle
        val words = (state as? HealthState.Shown)?.health?.words ?: model.store.words
        CompositionLocalProvider(LocalPhoneWords provides words) {
            if (tabs) ChatTabs(model.chat, model.consent, kept, health) else health(kept)
        }
        model.inboxEntry?.let {
            val home = !tabs || model.chat.state.collectAsState().value.place == ChatPlace.Health
            val settings = state.pages.lastOrNull() == Page.AboutYou
            val ready = clear && quietForPrompts(emptyList(), model.sheet, tour, values.state, aboutYou.state) &&
                model.export.state == Export.Idle
            CompositionLocalProvider(LocalSaveableStateRegistry provides kept) {
                InboxSheets(it, home && state is HealthState.Shown && (quiet || settings && ready), settings)
            }
        }
    }
    if (mode is Update.Restarting) {
        val view = LocalView.current
        Surface(Modifier.drawWithContent {
            drawContent()
            view.post { mode.drawn.complete(Unit) }
        }) { Waiting() }
    }
}

internal fun RecordStore.afterDraw(view: View): (Health) -> Unit = { health ->
    // A child can finish drawing before the rest of the window fails.
    if (awaitingFrame(health)) view.post { frameDrawn(health) }
}

internal val calendarChanges = setOf(Intent.ACTION_DATE_CHANGED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)
