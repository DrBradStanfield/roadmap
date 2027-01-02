package com.drstanfield.healthroadmap

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.chat.ChatConsent
import com.drstanfield.healthroadmap.chat.ChatFiles
import com.drstanfield.healthroadmap.chat.ChatModel
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.healthconnect.LiveTable
import com.drstanfield.healthroadmap.health.HealthEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.MeasureDetails
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.ReadEvent
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.on
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.health.retained
import com.drstanfield.healthroadmap.health.transition
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.ui.SyncEvent
import com.drstanfield.healthroadmap.ui.SyncSheet
import com.drstanfield.healthroadmap.ui.transition
import com.drstanfield.healthroadmap.record.recordDeleted
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private lateinit var sharing: ChatConsent

class RecordModel(application: Application, internal val store: RecordStore) : ViewModel() {
    internal var sheet by mutableStateOf<SyncSheet>(SyncSheet.Closed)
        private set

    internal fun sync(event: SyncEvent) {
        val before = sheet
        sheet = transition(before, event)
        val work = sheet
        if (before == work || work !is SyncSheet.Working) return
        val provider = store.latestSync?.provider
        if (provider == null) return sync(if (work == SyncSheet.LeavingRecovery) SyncEvent.Existing else SyncEvent.Open)
        viewModelScope.launch {
            val result = when (work) {
                SyncSheet.LeavingRecovery -> store.leaveRecovery((before as? SyncSheet.RecoveryQuestion)?.prompt)
                SyncSheet.Disconnecting -> store.disconnect((before as? SyncSheet.Question)?.prompt)
            }
            sync(SyncEvent.Answer(provider, result))
        }
    }

    internal val export = RecordExport(application)
    internal val originals = RecordPreview(application, store, viewModelScope)
    private val shown = MutableStateFlow<HealthState>(HealthState.Loading)
    val state: StateFlow<HealthState> = shown.asStateFlow()
    private val shared = application.assets.open("shared-constants.json").use { it.readBytes().decodeToString() }
    internal val fitness = store.live?.let {
        LiveTable(shared, application.assets.open("fitness-rules.json").bufferedReader().use { it.readText() })
    }
    internal val consent by lazy {
        if (!::sharing.isInitialized) sharing = ChatConsent(ChatFiles(application.noBackupFilesDir))
        sharing
    }
    internal val chat by lazy { ChatModel(viewModelScope, store, store.chatLine(application)) }
    internal val uploads = if (BuildConfig.UPLOADS_ENABLED && store.reminders != null)
        com.drstanfield.healthroadmap.upload.UploadEntry(application, store, viewModelScope, shared) else null
    internal val inboxEntry = store.inbox?.let {
        uploads ?: com.drstanfield.healthroadmap.upload.UploadEntry(application, store, viewModelScope, shared)
    }
    val tints: RowTints = RowTints.read(shared)
    val words: QuestionWords = QuestionWords.read(shared)

    /** Scroll and open cards for the activity's next life. They stay in memory: Android's own saved state goes outside the app. */
    var kept: Map<String, List<Any?>> = emptyMap()

    init {
        viewModelScope.launch {
            store.state.collect { next ->
                originals.checkRecord((next as? StoreState.Open)?.record)
                val before = (state.value as? HealthState.Shown)?.health
                send(HealthEvent.Stored(next))
                if ((next as? StoreState.Open)?.record?.health !== before) state.value.pages.forEach(::read)
            }
        }
    }

    init {
        viewModelScope.launch {
            store.erasures.collect {
                export.finish()
                originals.close()
                send(HealthEvent.Erased)
                kept = emptyMap()
            }
        }
        viewModelScope.launch { store.eraser.state.collect { if (it.recordDeleted) send(HealthEvent.Deleted) } }
    }

    override fun onCleared() {
        originals.close()
        export.cancel()
    }

    fun send(event: HealthEvent) = shown.update { it.on(event) }

    fun resume(checkInbox: Boolean = true) {
        viewModelScope.launch { store.resume(checkInbox) }
    }

    fun open(page: Page) {
        val before = state.value.pages.lastOrNull()
        send(HealthEvent.Opened(page))
        val opened = state.value.pages.lastOrNull()
        if (opened != null && opened !== before && opened.key == page.key) read(opened)
    }

    suspend fun figure(key: LibraryFigureKey): Figure? = (store.state.value as? StoreState.Open)?.record?.let { store.reader(it).figure(key) }

    private fun read(page: Page) {
        val record = (store.state.value as? StoreState.Open)?.record ?: return
        val reader = store.reader(record)
        viewModelScope.launch {
            val read = when (page) {
                is Page.Measure -> {
                    val details = reader.details(page.row)
                    val asking = page.copy(read = page.read.transition(ReadEvent.Ask(details)))
                    if (state.value.pages.none { it === page }) return@launch
                    send(HealthEvent.PageRead(asking, record.health))
                    val answer = reader.measure(page.row, details)
                    if (state.value.pages.none { it === asking }) return@launch
                    asking.copy(read = asking.read.transition(ReadEvent.Answer(answer)))
                }
                is Page.AllData -> {
                    val kept = page.read.retained
                    if (kept != null) {
                        val details = MeasureDetails(kept.seen, kept.due, kept.tiles, kept.guides)
                        val asking = page.copy(read = page.read.transition(ReadEvent.Ask(details)))
                        send(HealthEvent.PageRead(asking, record.health))
                    }
                    page.copy(read = Load.of(reader.measure(page.row)))
                }
                is Page.Guide -> page.copy(read = Load.of(reader.guide(page.link, page.view)))
                is Page.Question -> page.copy(guide = reader.guideFor(page.card))
                is Page.Screening -> page.copy(seen = record.seen)
                is Page.Fitness, is Page.Document, Page.AboutYou, Page.Delete -> page
            }
            send(HealthEvent.PageRead(read, record.health))
        }
    }
}
