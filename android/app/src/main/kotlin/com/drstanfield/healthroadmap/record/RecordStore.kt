package com.drstanfield.healthroadmap.record

import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.MutableSharedFlow
import android.content.Intent
import com.drstanfield.healthroadmap.bridge.ChatEditsPreview
import com.drstanfield.healthroadmap.bridge.CloudRecordView
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.FailedReason
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.RefusalReason
import com.drstanfield.healthroadmap.bridge.RemoveValueAnswer
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.bridge.UploadSaveOutcome
import com.drstanfield.healthroadmap.bridge.UploadSaveResult
import com.drstanfield.healthroadmap.chat.ChatHistory
import com.drstanfield.healthroadmap.chat.ChatLine
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.cloud.canStartDrive
import com.drstanfield.healthroadmap.cloud.NetworkReturn
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.CloudProviders
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.InboxEvent
import com.drstanfield.healthroadmap.engine.InboxReader
import com.drstanfield.healthroadmap.engine.parts
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.engineupdates.EngineBoot
import com.drstanfield.healthroadmap.engineupdates.Running
import com.drstanfield.healthroadmap.engineupdates.Swap
import com.drstanfield.healthroadmap.engineupdates.SwapFacts
import com.drstanfield.healthroadmap.engineupdates.Update
import com.drstanfield.healthroadmap.engineupdates.UpdateLoop
import com.drstanfield.healthroadmap.engineupdates.checkSeconds
import com.drstanfield.healthroadmap.engineupdates.planned
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.RecordReader
import com.drstanfield.healthroadmap.health.Removal
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.healthOf
import com.drstanfield.healthroadmap.medicines.MedicineEngine
import com.drstanfield.healthroadmap.onboarding.QuestionEngine
import com.drstanfield.healthroadmap.onboarding.Tour
import com.drstanfield.healthroadmap.onboarding.TourEvent
import com.drstanfield.healthroadmap.onboarding.mark
import com.drstanfield.healthroadmap.onboarding.transition as tourTransition
import com.drstanfield.healthroadmap.record.StoreEvent.CannotOpen
import com.drstanfield.healthroadmap.record.StoreEvent.CreateBegan
import com.drstanfield.healthroadmap.record.StoreEvent.FoundNone
import com.drstanfield.healthroadmap.record.StoreEvent.Landed
import com.drstanfield.healthroadmap.record.StoreEvent.RetryBegan
import com.drstanfield.healthroadmap.record.StoreEvent.SaveBegan
import com.drstanfield.healthroadmap.record.StoreState.Closed
import com.drstanfield.healthroadmap.record.StoreState.Why
import com.drstanfield.healthroadmap.reminders.ReminderEvent
import com.drstanfield.healthroadmap.reminders.ReminderMode
import com.drstanfield.healthroadmap.reminders.Reminders
import com.drstanfield.healthroadmap.supplements.SupplementEngine
import com.drstanfield.healthroadmap.values.MoveResult
import com.drstanfield.healthroadmap.values.ValueEngine
import com.drstanfield.healthroadmap.healthconnect.LiveAccess
import java.io.File
import com.drstanfield.healthroadmap.onboarding.PromptHistory
import com.drstanfield.healthroadmap.onboarding.PromptRules
import java.time.LocalDate
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

enum class SaveFeedback { Save, Tick }

/**
 * Holds the record, and changes it one turn at a time in the order asked.
 * Its scope is its own: a caller that goes away stops waiting, and its save still finishes.
 */
class RecordStore internal constructor(
    private val file: RecordFile,
    providers: CloudProviders?,
    internal val reminders: Reminders?,
    internal val live: LiveAccess?,
    private val updates: () -> EngineBoot? = { null },
    internal val updater: UpdateLoop? = null,
    observe: (() -> Unit) -> NetworkReturn = ::NetworkReturn,
    internal val promptRules: PromptRules? = null,
    private val market: Market = Market { null },
    inboxReader: (RecordStore.() -> InboxReader)? = null,
    inboxEnabled: Boolean = com.drstanfield.healthroadmap.BuildConfig.INBOX_ENABLED,
    private val packagedWords: () -> String? = { null },
    private val openEngine: suspend (EnginePorts) -> EngineHost,
) {
    constructor(file: RecordFile, reminders: Reminders? = null, open: suspend () -> EngineHost) : this(file, reminders, null, open)
    internal constructor(file: RecordFile, reminders: Reminders?, live: LiveAccess?, open: suspend () -> EngineHost) : this(file, null, reminders, live, openEngine = { open() })
    internal constructor(
        providers: CloudProviders, reminders: Reminders? = null, live: LiveAccess? = null,
        network: (() -> Unit) -> NetworkReturn = ::NetworkReturn, open: suspend (EnginePorts) -> EngineHost,
    ) : this(providers.file, providers, reminders, live, observe = network, openEngine = open)
    internal constructor(box: Dropbox, reminders: Reminders? = null, open: suspend (EnginePorts) -> EngineHost) :
        this(box.providers, reminders, open = open)
    internal constructor(file: RecordFile, box: Dropbox?, reminders: Reminders?, updates: () -> EngineBoot?, updater: UpdateLoop? = null, open: suspend (EnginePorts) -> EngineHost) :
        this(file, box?.providers, reminders, null, updates, updater, openEngine = open)

    private val promptHistory = MutableStateFlow(PromptHistory())
    internal val prompts = promptHistory.asStateFlow()

    internal fun claim(before: PromptHistory, after: PromptHistory): Boolean {
        if (!promptHistory.compareAndSet(before, after)) return false
        enqueue { file.keepPrompts(Json.encodeToString(promptHistory.value)) }
        return true
    }

    private fun changed(personal: Boolean) {
        val rules = promptRules ?: return
        val today = LocalDate.now().toString()
        val before = promptHistory.value
        promptHistory.update { it.changed(today, personal, rules) }
        if (before != promptHistory.value) file.keepPrompts(Json.encodeToString(promptHistory.value))
    }

    private lateinit var running: Running

    private var refused = 0L

    private val scope = CoroutineScope(Dispatchers.IO)
    private val shown = MutableStateFlow<StoreState>(StoreState.Opening)
    val state: StateFlow<StoreState> = shown.asStateFlow()

    // Several windows can be listening to the same store.
    private val responses = MutableSharedFlow<AtomicReference<SaveFeedback?>>(extraBufferCapacity = 16)
    internal val feedback = responses.mapNotNull { it.getAndSet(null) }

    private val turns = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private lateinit var engine: EngineClient

    private val guide = MutableStateFlow<Tour>(Tour.New)
    val tour = guide.asStateFlow()
    internal var eraseCount = 0L
        private set

    val eraser = Eraser(::erase)
    private val files = providers?.files ?: CloudFiles(file)
    private val cloud = providers?.let {
        val reader = if (inboxEnabled) inboxReader?.invoke(this) else null
        CloudConnection(it, eraser, scope, ::enqueue, ::showCloud, ::retryCleanup, ::showPhone, reader) { event -> refreshReminders(event) }
    }
    internal val inbox = cloud?.takeIf { it.inbox != null }?.let { Inbox(this, scope, it, file.inbox) }
    private val follow get() = FollowErase(file, engine, eraser) { clearPreferences() && file.clearOriginals() }
    internal val syncPage = cloud?.status?.asSharedFlow()
    internal val syncStatus: Flow<CloudStep.Status> = syncPage?.map { it.answer } ?: emptyFlow()
    internal val connectionRefused: Flow<String> = cloud?.refused ?: emptyFlow()

    internal val drive get() = cloud?.drive
    internal val network by lazy { observe(::online) }
    internal fun online() = enqueue { if (shown.value !is Closed) cloud?.online() }

    internal fun dismissDrive() {
        val grant = drive ?: return
        grant.dismiss()
        // A tap may still be waiting for its turn to claim the attempt.
        enqueue { grant.dismiss() }
    }

    internal fun consentReturned(consent: SignInState.Consent, data: Intent?) {
        scope.launch { attempt { drive?.returned(consent, data) } }
    }

    internal val signIns get() = cloud?.signIns

    internal val pulls by lazy { Pulls() }

    internal suspend fun pullCloud(seen: Seen) {
        turn {
            val now = open?.seen ?: return@turn null
            val linked = cloud ?: return@turn null
            if (eraser.state.value == Erase.Idle && seen.session != null && linked.session == seen.session &&
                now.session == seen.session && now.erase == seen.erase && now.epoch == seen.epoch
            ) attempt { linked.syncNow() } else null
        }?.join()
    }

    internal fun syncNow() = enqueue { if (eraser.state.value == Erase.Idle) cloud?.syncNow() }

    internal suspend fun leaveRecovery(question: Disconnect.Question? = null): Disconnect = turn {
        if (eraser.state.value != Erase.Idle || shown.value != StoreState.NoRecord) return@turn Disconnect.Failed
        attempt {
            when (val disk = file.read()) {
                RecordResult.Absent -> cloud?.leaveRecovery(question)
                RecordResult.DidNotLoad -> Disconnect.Protected(Closed(Why.DidNotLoad))
                RecordResult.Damaged -> Disconnect.Protected(Closed(Why.Damaged))
                is RecordResult.Record -> when (val result = draw(disk.text, emptyMap())) {
                    is CannotOpen -> Disconnect.Protected(result.closed)
                    else -> Disconnect.Failed
                }
            }
        } ?: Disconnect.Failed
    }

    internal suspend fun disconnect(question: Disconnect.Question? = null): Disconnect {
        if (question != null) {
            cloud?.inbox?.send(InboxEvent.End)
            inbox?.interrupt()
        }
        return turn {
            val result = attempt {
                if (eraser.state.value != Erase.Idle) return@attempt Disconnect.Failed
                cloud?.disconnect(question) {
                    val copy = draw(it, emptyMap()) as? Landed
                    copy != null && retryCleanup(copy.record) == Cleanup.Done
                }
            } ?: Disconnect.Failed
            if (question != null && result != Disconnect.Done && result != Disconnect.NothingCopied) refreshInbox(open)
            result
        }
    }

    private fun refreshInbox(record: OpenRecord?) {
        val session = record?.session ?: return
        cloud?.inboxView(CloudRecordView(record.text, record.seen.erase, session))
    }

    internal suspend fun beginSignIn(provider: String, seen: SignInState = SignInState.None): String? = turn {
        val current = drive?.takeIf { it.provider == provider }?.state?.value
        if (current != null && !current.canStartDrive(seen)) return@turn null
        val work = if (eraser.state.value == Erase.Idle && (shown.value !is Closed || file.checking())) attempt { cloud?.begin(provider) } else null
        if (work == null) {
            drive?.takeIf { it.provider == provider && latestSync?.provider != provider }?.notKept()
            return@turn null
        }
        scope.async { attempt(work) }
    }?.await()

    private fun enqueue(work: suspend () -> Unit) {
        turns.trySend { watched { attempt(work) } }
    }

    internal suspend fun foreground(restart: (Job) -> Unit, quiet: (SwapFacts) -> Boolean) {
        val loop = updater ?: return
        val boot = attempt { updates()?.foreground() } ?: return
        loop.run(
            newer = { newer(boot) },
            interval = { turn { if (::running.isInitialized) running.host.updateInterval else checkSeconds } },
            swap = { job ->
                if (withContext(Dispatchers.Main) { quiet(SwapFacts()) }) swap(boot, loop, job, restart, quiet)
            },
        )
    }

    internal suspend fun newer(boot: EngineBoot) =
        turn { ::running.isInitialized && attempt { boot.newer(maxOf(running.version, refused)) } != null }

    internal suspend fun swap(
        boot: EngineBoot, loop: UpdateLoop, job: Job, restart: (Job) -> Unit = {}, quiet: (SwapFacts) -> Boolean,
    ) {
        val ready = withContext(NonCancellable) { prepareSwap(boot, loop, job, quiet) } ?: return
        val cover = loop.state.value as? Update.Restarting ?: return
        try {
            cover.drawn.await()
            turn {
                if (shown.value !== ready || loop.state.value !== cover) return@turn
                val version = attempt { boot.newer(maxOf(refused, running.version)) } ?: return@turn
                val facts = facts(ready) ?: return@turn
                if (facts.decision() != Swap.Restart) return@turn
                if (!withContext(Dispatchers.Main) { job.isActive && clear(facts, quiet) }) return@turn
                val marked = file.markRestart(version)
                withContext(Dispatchers.Main) {
                    if (marked && !(job.isActive && clear(facts, quiet))) return@withContext
                    refused = version
                    if (marked) runCatching { restart(job) }
                }
            }
        } finally {
            loop.send(Update.Action.Finish)
        }
    }

    private suspend fun prepareSwap(
        boot: EngineBoot, loop: UpdateLoop, job: Job, quiet: (SwapFacts) -> Boolean,
    ): StoreState.Ready? = turn {
        val waiting = loop.state.value as? Update.Waiting ?: return@turn null
        val ready = shown.value as? StoreState.Ready ?: return@turn null
        val facts = facts(ready) ?: return@turn null
        when (facts.decision()) {
            Swap.Wait -> return@turn null
            Swap.InPlace -> {
                inPlace(boot, loop, job, ready, facts, quiet)
                return@turn null
            }
            Swap.Restart -> {
                attempt { boot.newer(maxOf(refused, running.version)) } ?: return@turn null
                if (!withContext(Dispatchers.Main) { job.isActive && clear(facts, quiet) }) return@turn null
                loop.send(Update.Action.Freeze, cover = Update.Restarting(waiting))
                ready
            }
        }
    }

    private fun facts(ready: StoreState.Ready): SwapFacts? = file.holding {
        if (!ready.confirmed || running.awaitingFrame() || file.firstRunUnderWay()) return@holding null
        val link = file.read(SyncFile.PROVIDER)
        val linked = link != RecordResult.Absent
        val session = cloud?.snapshot
        val status = latestSync
        val seen = ready.record.seen
        if (linked) {
            if (link !is RecordResult.Record || session == null || link.text != session.provider) return@holding null
            if (session.session != ready.record.session || status?.provider != link.text) return@holding null
        }
        SwapFacts(
            inbox = inbox?.atRest == false,
            connection = session,
            linked = linked,
            status = status?.answer?.status,
            counted = linked && runCatching { file.counted() }.getOrNull() == EraseWatch.Counted(seen.epoch, seen.erase),
            attempt = linked && file.read(SyncFile.ATTEMPT) != RecordResult.Absent,
            exported = file.exported(),
            firstConnect = linked && file.read(SyncFile.FIRST_CONNECT) != RecordResult.Absent,
            pending = file.read(SyncFile.PENDING) != RecordResult.Absent,
            checking = file.checking(),
            chatErase = file.chatErasePending(),
        )
    }

    private fun clear(facts: SwapFacts, quiet: (SwapFacts) -> Boolean): Boolean {
        val current = facts.copy(
            inbox = inbox?.atRest == false,
            erase = eraser.state.value,
            signIns = signIns?.values.orEmpty().map { it.value },
            originals = previews.map { it() },
        )
        return current.decision() != Swap.Wait && quiet(current)
    }

    private suspend fun inPlace(
        boot: EngineBoot, loop: UpdateLoop, job: Job, ready: StoreState.Ready, facts: SwapFacts, quiet: (SwapFacts) -> Boolean,
    ) {
        val old = running
        val id = file.deviceId() ?: return
        if ((file.read() as? RecordResult.Record)?.text != ready.record.text) return
        withContext(Dispatchers.Main) {
            if (job.isActive && clear(facts, quiet) && old.host.freeze()) {
                loop.send(Update.Action.Freeze)
            }
        }
        if (loop.state.value != Update.Frozen) return
        old.host.retire()
        loop.send(Update.Action.Retire)
        replaceHost(boot, old, ready.record, id, job)
        loop.send(Update.Action.Finish)
    }

    internal val words get() = if (::engine.isInitialized) engine.words else null

    private suspend fun install(selected: Running, id: String, drawn: OpenRecord?): OpenRecord? {
        val parts = selected.host.parts(packagedWords())
        running = selected
        if (::engine.isInitialized) engine.replace(parts) else engine = EngineClient(parts, id)
        return drawn?.run { OpenRecord(text, Health(health.screen, health.lines, parts.words), choices, session) }
    }

    private suspend fun replaceHost(boot: EngineBoot, old: Running, before: OpenRecord, id: String, job: Job) {
        val ports = cloud?.ports ?: EnginePorts()
        val wanted = attempt { boot.newer(old.version) }
        val next = if (job.isActive) runCatching { downloaded(id, ports, boot, old.version) }.getOrNull() else null
        send(SaveBegan)
        val drawn = next?.second
        if (next != null && drawn != null && drawn.text == before.text && job.isActive) {
            send(Landed(checkNotNull(install(next.first, id, drawn))))
        } else {
            if (job.isActive && wanted != null) refused = wanted
            next?.first?.host?.discard()
            // Only an engine that could not open is bad. A swap cut short by storage or by leaving is not that.
            attempt { boot.defer() }
            val back = runCatching { old.reopen() }.getOrNull()
            if (back == null) send(DID_NOT_LOAD) else {
                install(Running(back, old.version, old.reopen), id, null)
                send(Landed(before))
            }
        }
    }

    internal fun hidden() = enqueue { cloud?.hidden() }

    init {
        scope.launch {
            if (promptRules != null) file.prompts()?.let { text ->
                promptHistory.value = runCatching { Json.decodeFromString<PromptHistory>(text) }.getOrDefault(PromptHistory())
            }
            guide.value = tourTransition(guide.value, TourEvent.Read(file.tourMark()))
            open()
            reminders?.restore(file)
            // Disconnect may have removed the link just before the process stopped.
            if (reminders?.view?.value?.mode is ReminderMode.Paused && file.read(SyncFile.PROVIDER) == RecordResult.Absent) {
                refreshReminders(ReminderEvent.Compatible)
            }
            for (turn in turns) turn()
        }
    }

    internal suspend fun <T : Any> history(at: Long, work: suspend ChatHistory.() -> T?): T? = turn {
        if (!eraser.accepts(at) || open == null) null else attempt {
            checkNotNull(ChatHistory(file, eraser, engine::chat).work())
        }
    }?.takeIf { eraser.accepts(at) }

    internal fun chatLine(phone: android.content.Context) = ChatLine(phone, engine)

    fun reader(record: OpenRecord) = RecordReader(engine, record)

    internal val previews = mutableSetOf<() -> Original>()

    internal suspend fun preview(
        document: ShelfDocument, folders: Set<String>, copy: File,
    ): Original = withContext(Dispatchers.IO) {
        previewOnDisk(document, folders, copy)
    }

    private suspend fun previewOnDisk(document: ShelfDocument, folders: Set<String>, copy: File): Original {
        val at = eraser.generation.value
        val record = open ?: return Original.Problem.Failed
        // Not a turn: a slow download must not hold up a save.
        val shown = attempt { files.preview(record, document, folders, engine, copy, latestSync?.answer) }
        val same = open?.let { it.session == record.session && it.seen.erase == record.seen.erase && it.seen.epoch == record.seen.epoch } == true
        if (eraser.accepts(at) && same) return shown ?: Original.Problem.Failed
        if (shown is Original.Showing) {
            shown.file.delete()
            shown.file.parentFile?.delete()
        }
        return Original.Problem.Failed
    }

    internal val uploads get() = engine

    internal val latestSync get() = cloud?.status?.replayCache?.lastOrNull()

    internal fun uploadRecord(seen: Seen, at: Long) = open?.takeIf {
        (seen.session == it.session || accepts(seen, it)) && it.seen.erase == seen.erase && it.seen.epoch == seen.epoch && eraser.accepts(at)
    }

    internal suspend fun uploadConsent(seen: Seen, at: Long, write: () -> Unit) = turn {
        uploadRecord(seen, at) != null && runCatching(write).isSuccess
    }

    internal suspend fun withdrawUpload(write: () -> Unit): Boolean {
        suspend fun withdraw() = turn { runCatching(write).isSuccess }
        val active = inbox ?: return withdraw()
        val result = CompletableDeferred<Boolean>()
        active.off {
            if (runCatching { file.inbox.oweOff() }.isFailure) false
            else {
                result.complete(withdraw())
                true
            }
        }.invokeOnCompletion { result.complete(false) }
        return result.await()
    }

    internal suspend fun saveUpload(
        seen: Seen, state: String, at: Long = eraser.generation.value, originals: Map<String, UploadFile> = emptyMap(),
    ): Pair<SaveResult, UploadSaveOutcome?> {
        suspend fun write() = writeUpload(seen, state, at, originals)
        return inbox?.save { write() } ?: write()
    }

    private suspend fun writeUpload(
        seen: Seen, state: String, at: Long, originals: Map<String, UploadFile>,
    ): Pair<SaveResult, UploadSaveOutcome?> {
        var outcome: UploadSaveOutcome? = null
        val result = change(onThrow = SaveResult.NotConfirmed) { record ->
            val saved = saveInTurn(record, seen) { current, _ ->
                if (uploadRecord(seen, at) !== current) return@saveInTurn Made(null, SaveResult.Refused(SharedWords.CHANGED, null))
                val answer = engine.uploadSave(state, current, if (current.session == null) emptyMap() else originals)
                outcome = answer.valueOrNull()?.outcome
                uploaded(answer, current.seen)
            }
            // The engine commits to the phone before flushing. Sync reports what Dropbox still owes.
            if (record.session != null) when (saved) {
                SaveResult.Saved -> attempt { cloud?.flushUpload() }
                SaveResult.NotConfirmed -> attempt { cloud?.publishStatus() }
                else -> Unit
            }
            saved
        }
        // A merge during the flush can queue an erase behind the save turn.
        if (result == SaveResult.Saved && turn { !eraser.accepts(at) || open?.seen?.let { it.erase != seen.erase } == true }) {
            return SaveResult.Refused(SharedWords.CHANGED, null) to null
        }
        return result to outcome.takeIf { result == SaveResult.Saved }
    }

    private fun uploaded(answer: EngineResult<UploadSaveResult>, seen: Seen): Made = when (answer) {
        is EngineResult.Answer -> with(answer.value) {
            when {
                !ok -> Made(null, message?.let { SaveResult.Refused(it, null) })
                record == null || outcome == null || (seen.session != null && erase != seen.erase) -> Made(null, SaveResult.NotConfirmed)
                else -> Made(record, personal = outcome.values + (outcome.labScreenings ?: 0L) > 0L)
            }
        }
        is EngineResult.Failure -> Made(null, (answer.failure as? EngineFailure.Refused)?.let { SaveResult.Refused(it.message, null) })
        is EngineResult.Broken -> Made(null, SaveResult.NotConfirmed)
        is EngineResult.Missing -> Made(null)
    }

    val questions get() = QuestionEngine(engine)

    val values get() = ValueEngine(engine)

    val supplements get() = SupplementEngine(engine)

    val medicines get() = MedicineEngine(engine)

    suspend fun number(typed: String): Double? = engine.number(typed)

    /** `seen` is what the sheet showed as it opened. */
    suspend fun save(edit: EngineEdit, seen: Seen): SaveResult = save(seen, switching = edit is EngineEdit.Units, tours = edit !is EngineEdit.Units && edit !is EngineEdit.LpaUnit) { record, epoch ->
        if (seen.erase == record.seen.erase && record.shows(edit)) Made(record.text) else made(record, edit, seen, epoch)
    }

    /** A unit the record shows already may only be the default. Saved, it would stop following the record's units. */
    private fun OpenRecord.shows(edit: EngineEdit) = edit == EngineEdit.Units(seen.units) || edit == EngineEdit.LpaUnit(seen.lpaUnit)

    /** The edit is worked out in its own turn, from the record as it then stands. With none the record holds the change already, and a failure saves nothing. */
    suspend fun save(seen: Seen, feedback: SaveFeedback = SaveFeedback.Save, edit: suspend (OpenRecord) -> Result<EngineEdit?>): SaveResult = save(seen, switching = false) { record, epoch ->
        edit(record).fold({ if (it == null) Made(record.text) else made(record, it, seen, epoch, feedback) }, { Made(null, if (it is RecordChanged) SaveResult.Refused(SharedWords.CHANGED, null) else null) })
    }

    private fun accepts(seen: Seen, record: OpenRecord) = cloud?.accepts(seen, record) ?: (seen.session == record.session)

    /** For an answer the page found in the record already. */
    suspend fun confirm(seen: Seen): SaveResult = change { record -> if (accepts(seen, record) && seen.erase == record.seen.erase) held(record) else SaveResult.Refused(SharedWords.CHANGED, null) }

    private suspend fun made(record: OpenRecord, edit: EngineEdit, seen: Seen, epoch: Long, feedback: SaveFeedback = SaveFeedback.Save): Made {
        val made = if (record.session == null) engine.edit(record.text, edit, seen, Instant.now(), epoch) else engine.cloudEdit(edit, seen)
        return when (made) {
            is EngineResult.Answer -> made.value.record?.let { Made(it, feedback = feedback) } ?: unreadable(record)
            is EngineResult.Failure -> Made(null, (made.failure as? EngineFailure.Refused)?.let { SaveResult.Refused(it.message, it.existingId) })
            else -> unreadable(record)
        }
    }

    private suspend fun unreadable(record: OpenRecord): Made {
        if (record.session == null) return Made(null)
        attempt { cloud?.publishStatus() }
        return Made(null, SaveResult.NotConfirmed)
    }

    suspend fun preview(record: OpenRecord, from: String, to: String) = engine.moveTest(record.text, record.seen) {
        put("kind", "preview")
        put("from", from)
        put("to", to)
    }.valueOrNull()

    suspend fun moveTest(seen: Seen, plan: MoveTestAnswer.Preview, answers: Map<String, String>): MoveResult {
        var refusal: MoveResult = MoveResult.Changed
        val result = save(seen) { record, epoch ->
            if (epoch < 0) return@save Made(null, SaveResult.Refused(SharedWords.CHANGED, null))
            val answer = engine.moveTest(record.text, seen.inUnitsOf(record.seen)) {
                put("kind", "move")
                put("from", plan.from)
                put("to", plan.to)
                put("expectedIds", Json.encodeToJsonElement(plan.rows.map { it.id }))
                put("keep", Json.encodeToJsonElement(answers))
                put("target", if (record.session == null) "phone" else "cloud")
                put("erase", seen.erase)
                put("epoch", epoch)
            }
            if (answer is EngineResult.Failure) return@save Made(null)
            when (val moved = answer.valueOrNull()) {
                is MoveTestAnswer.Saved -> Made(moved.record)
                is MoveTestAnswer.Changed -> Made(null, SaveResult.Refused(moved.message, null))
                is MoveTestAnswer.Invalid -> {
                    refusal = MoveResult.Invalid(moved.reason, moved.message)
                    Made(null, SaveResult.Refused(moved.message, null))
                }
                else -> unreadable(record)
            }
        }
        return when (result) {
            SaveResult.Saved -> MoveResult.Saved
            SaveResult.NotConfirmed -> MoveResult.NotConfirmed
            is SaveResult.Refused -> refusal
            else -> MoveResult.Error
        }
    }

    /** Marks a value's rows as a mistake. Nothing is deleted, and nothing changes when any of them has changed since the page showed it. */
    suspend fun remove(removal: Removal): SaveResult = save(removal.seen) { record, epoch ->
        val answer = engine.removeValue(record.text) {
            put("kind", "remove")
            put("ids", Json.encodeToJsonElement(removal.value.ids))
            put("target", if (record.session == null) "phone" else "cloud")
            put("erase", removal.seen.erase)
            put("epoch", epoch)
        }
        if (answer is EngineResult.Failure) return@save Made(null)
        val removed = answer.valueOrNull() ?: return@save unreadable(record)
        Made((removed as? RemoveValueAnswer.Saved)?.record, (removed as? RemoveValueAnswer.Changed)?.let { SaveResult.Refused(it.message, null) })
    }

    internal suspend fun chatEdit(at: Long, asked: Seen, edit: EngineEdit,
        preview: (ChatEditsPreview?) -> Unit = {},
    ): SaveResult = save(asked, switching = false) { record, epoch ->
        val now = record.seen
        if (!eraser.accepts(at) || asked.erase != now.erase || asked.epoch != now.epoch) {
            preview(null)
            return@save Made(null, SaveResult.Refused(SharedWords.CHAT_ERASED, null))
        }
        if (edit is EngineEdit.ChatEdits && edit.part == "medications") {
            val answer = engine.chatEdits(record.text, edit, now)
            preview(answer)
            val meds = answer?.medications
            if (meds == null || meds.refusal != null) return@save Made(null)
        }
        val made = made(record, edit, now, epoch)
        Made(made.record, made.refused) { rename ->
            synchronized(eraser) {
                check(eraser.accepts(at))
                rename()
            }
        }
    }

    /** What the engine made of a change: the next record, or why there is none. */
    private class Made(val record: String?, val refused: SaveResult? = null, val personal: Boolean = true, val feedback: SaveFeedback = SaveFeedback.Save, val commit: (() -> Unit) -> Unit = { it() })

    private suspend fun save(seen: Seen, switching: Boolean = false, tours: Boolean = true, make: suspend (OpenRecord, epoch: Long) -> Made): SaveResult = change { record ->
        saveInTurn(record, seen, switching, tours, make)
    }

    private suspend fun saveInTurn(
        record: OpenRecord, seen: Seen, switching: Boolean = false, tours: Boolean = true,
        make: suspend (OpenRecord, Long) -> Made,
    ): SaveResult {
        val first = put(seen, switching, tours, record, make)
        val others = (shown.value as? StoreState.Ready)?.record
        // Another writer changed the file first, so the edit is worked out once more on what it wrote.
        return if (first is SaveResult.NotSaved && others != null && others !== record) {
            send(SaveBegan)
            put(seen, switching, tours, others, make)
        } else {
            first
        }
    }

    private suspend fun put(seen: Seen, switching: Boolean, tours: Boolean, record: OpenRecord, make: suspend (OpenRecord, Long) -> Made): SaveResult {
        if (!accepts(seen, record)) return SaveResult.Refused(SharedWords.CHANGED, null)
        // The engine compares epochs only. No record is at -1, so it refuses another erase identity in its own words.
        val epoch = if (seen.erase == record.seen.erase) seen.epoch else -1L
        val before = if (record.session != null) files.doubtfulWrites() else null
        val made = make(record, epoch)
        val next = made.record ?: return made.refused ?: SaveResult.NotSaved()
        val doubtful = before != null && files.doubtfulWrites() != before
        if (next == record.text) return if (doubtful) SaveResult.NotConfirmed else held(record)
        val choices = if (switching) emptyMap() else record.choices
        val result = if (record.session != null) {
            send(attempt { draw(next, choices) } ?: DID_NOT_LOAD)
            if (doubtful) SaveResult.NotConfirmed else SaveResult.Saved
        } else {
            val drawn = draw(next, choices) as? Landed ?: return SaveResult.NotSaved()
            written(cloud?.replace(next, record.text, made.commit) ?: file.replace(next, record.text, made.commit), drawn.record, record)
        }
        if (result !is SaveResult.NotSaved) {
            cloud?.edited()
            val personal = made.personal && !switching && attempt { file.firstRunUnderWay() } == false
            if (personal && result == SaveResult.Saved) {
                attempt { changed(true) }
                attempt { responses.emit(AtomicReference(made.feedback)) }
            }
            if (personal && tours && guide.value is Tour.Active) attempt { advance(TourEvent.Saved) }
            if (switching) attempt { file.keepUnitChoices("{}") }
        }
        return result
    }

    /** `record` holds the change already. After a write the disk did not confirm it is written over itself, which syncs the file and its folder again. */
    private suspend fun held(record: OpenRecord): SaveResult =
        if ((shown.value as? StoreState.Open)?.confirmed == false) written(file.replace(record.text, over = record.text), record, record) else SaveResult.Saved

    /** Shows one test in `system`, "si" or "conventional", on this phone only. The record's own is no choice, so the test follows the record again. */
    suspend fun chooseUnits(metric: String, system: String): SaveResult = change { record ->
        val choices = if (system == record.health.screen.myData.unitSystem) record.choices - metric else record.choices + (metric to system)
        if (choices == record.choices) return@change SaveResult.Saved
        val drawn = draw(record.text, choices)
        if (drawn !is Landed || !file.keepUnitChoices(Json.encodeToString(choices))) return@change SaveResult.NotSaved()
        send(drawn)
        SaveResult.Saved
    }

    /** Makes this phone's first record, in the phone's own units. Writes nothing where there is one, and answers Saved. */
    suspend fun create(): SaveResult = inTurn {
        if (cloud?.session != null && shown.value is StoreState.Open) return@inTurn SaveResult.Saved
        send(CreateBegan)
        val made = when (val now = shown.value) {
            StoreState.Opening -> createInTurn()
            is Closed -> SaveResult.Refused(now.words, null)
            else -> SaveResult.NotSaved()
        }
        if (made is SaveResult.NotSaved && shown.value is StoreState.Open) SaveResult.Saved else made
    }

    private suspend fun createInTurn(): SaveResult {
        val text = newRecord()
        val drawn = text?.let { draw(it, emptyMap()) }
        if (drawn is Landed) {
            val result = written(cloud?.create(text) ?: file.create(text), drawn.record, null)
            if (result !is SaveResult.NotSaved) cloud?.edited()
            return result
        }
        send(FoundNone)
        return SaveResult.NotSaved()
    }

    /** Every save asked for before it lands first and is erased with the rest. One asked for after it names the older erase, and is refused. */
    private suspend fun erase(ask: RunErase): EraseEvent = turn {
        if (!::engine.isInitialized) return@turn EraseEvent.Ended(EraseOutcome.NotRead)
        val before = open
        if (cloud != null && ask.damaged == null && cloud.session != null && before != null) {
            val outcome = attempt { cloud.erase(before) } ?: CloudErase.Unknown
            if (outcome == CloudErase.Unknown) {
                send(SaveBegan)
                send(DID_NOT_LOAD)
            }
            if (outcome is CloudErase.Landed) attempt { keepUnits(before.seen.units) }
            else if (outcome != CloudErase.Unknown) refreshInbox(open)
            return@turn EraseEvent.Ended(outcome)
        }
        if (cloud != null && attempt { cloud.prepareLocalChange() } != true) {
            return@turn EraseEvent.Ended(if (file.read(SyncFile.PROVIDER) is RecordResult.Record) CloudErase.Unreachable else EraseOutcome.NotSaved)
        }
        send(SaveBegan)
        val erased = attempt {
            EraseTurn(file, engine, { (draw(it, emptyMap()) as? Landed)?.record }, ::clearPreferences, { newRecord() }).run(ask, before?.seen?.units ?: phoneUnits())
        } ?: Erased(EraseOutcome.NotSaved)
        if (erased.record != null) guide.value = tourTransition(guide.value, TourEvent.Erased)
        when {
            erased.record != null -> send(StoreEvent.Erased(erased.record, confirmed = (erased.answer as? EraseEvent.Ended)?.outcome in setOf(EraseOutcome.Deleted, EraseOutcome.ChatPending)))
            before != null -> send(erased.onDisk?.let { attempt { found(it, before) } ?: DID_NOT_LOAD } ?: Landed(before))
        }
        erased.answer
    }

    internal suspend fun keepUnits(units: String) {
        val record = open ?: return
        if (record.seen.units == units) return
        val next = engine.cloudEdit(EngineEdit.Units(units), record.seen).valueOrNull()?.record ?: return
        send(SaveBegan)
        cloud?.edited()
        send(attempt { draw(next, emptyMap()) } ?: DID_NOT_LOAD)
    }

    internal suspend fun clearPreferences(): Boolean {
        // The app's own cache, swept at launch too: never a reason to refuse an erase.
        file.clearPreviews()
        val disconnected = live?.erase() != false
        val cleared = runCatching { file.clearUploadConsent() }.isSuccess
        val inbox = file.inbox.cleanUp(erase = true)
        if (!file.clearReminders()) return false
        eraseCount++
        reminders?.erase(eraseCount)
        return cleared && disconnected && inbox
    }

    internal suspend fun remind(event: ReminderEvent? = null, restore: Boolean = false) = turn {
        refreshReminders(event, restore)
    }

    private suspend fun refreshReminders(event: ReminderEvent? = null, restore: Boolean = false) {
        val target = reminders ?: return
        attempt {
            // With a cloud open, the phone's copy is written later and merged, so its bytes differ from the record shown.
            val text = open?.takeIf { it.session != null }?.text ?: (file.read() as? RecordResult.Record)?.text
            val newer = (shown.value as? Closed)?.why == Why.Newer
            if (cloud != null && event == null && file.checking()) return@attempt target.cancel()
            val answer = if (text != null && (newer || text == open?.text)) {
                attempt { engine.reminders(text, Instant.now()) }
            } else null
            target.refresh(file, eraseCount, event, if (newer) null else answer?.valueOrNull(),
                (answer as? EngineResult.Failure)?.reminderEpoch, text, restore)
        } ?: target.cancel()
    }

    /** Answered after every save asked for before it. */
    suspend fun firstRunUnderWay(): Boolean = turn(file::firstRunUnderWay)

    suspend fun beginFirstRun(): Boolean = turn {
        (cloud == null || attempt { cloud.prepareLocalChange() } == true) && file.beginFirstRun()
    }

    suspend fun endFirstRun(): Boolean = turn {
        if (file.firstRunUnderWay()) advance(TourEvent.Started)
        file.endFirstRun()
    }

    fun tip(event: TourEvent.AtList) {
        turns.trySend { advance(event) }
    }

    private fun advance(event: TourEvent) {
        val before = guide.value
        val next = tourTransition(before, event)
        // If the phone is full, losing the remaining tips is better than repeating one.
        if (before.mark != next.mark && !file.keepTour(next.mark)) file.clearTour()
        guide.value = next
    }

    /** The app is back in front: the day may have changed, and a record that did not load may load now. */
    suspend fun resume(checkInbox: Boolean = true) {
        enqueue {
            if (shown.value !is Closed) {
                val session = cloud?.session
                cloud?.visible()
                if (checkInbox && session != null) inbox?.run("auto")
            }
        }
        when (state.value) {
            is Closed -> inTurn {
                if ((shown.value as? Closed)?.why == Why.DidNotLoad && cloud?.session != null) {
                    cloud.retryDrawing()
                } else {
                    send(RetryBegan)
                    if (shown.value == StoreState.Opening) open() else refreshReminders()
                }
                SaveResult.Saved
            }
            is StoreState.Open -> change { record ->
                (draw(record.text, record.choices) as? Landed)?.let(::send)
                SaveResult.Saved
            }
            else -> remind()
        }
    }

    private suspend fun open() {
        file.cleanUp()
        if (cloud != null) cloud.launchClean else {
            file.inbox.cleanUp(erase = false)
            if (file.read(SyncFile.PROVIDER) == RecordResult.Absent) file.inbox.finishDisconnect()
        }
        if (!file.checking()) file.finishChatErase()
        // A build without sync must never edit a linked file without its pending mark.
        if (cloud == null && file.read(SyncFile.PROVIDER) != RecordResult.Absent) return send(DID_NOT_LOAD)
        val id = file.deviceId() ?: return send(DID_NOT_LOAD)
        val first = if (::running.isInitialized && running.host.active) null else {
            if (updater != null) refused = maxOf(refused, file.restarted())
            val (selected, drawn) = openedEngine(id) ?: return send(DID_NOT_LOAD)
            install(selected, id, drawn)
        }
        if (cloud != null && attempt { cloud.start(engine) } != true) return send(DID_NOT_LOAD)
        if (cloud != null && file.checking()) {
            eraser.send(EraseEvent.Interrupted)
            reminders?.cancel()
            send(DID_NOT_LOAD)
            attempt { cloud.visible() }
            return
        }
        showWhatIsOnDisk(first)
        if (shown.value !is Closed) attempt { cloud?.visible() }
    }

    private suspend fun retryCleanup(record: OpenRecord) =
        follow.shown(record.text, EraseWatch.Counted(record.seen.epoch, record.seen.erase))

    private suspend fun showPhone() {
        if (file.checking()) return
        send(RetryBegan)
        send(SaveBegan)
        showWhatIsOnDisk()
    }

    private suspend fun showCloud(view: CloudRecordView, chat: ChatStep): Cleanup {
        val last = attempt { file.counted() }
        val count = EraseWatch.Counted(view.eraseEpoch ?: 0, view.erase)
        if (last != null && count.epoch < last.epoch) return Cleanup.Unconfirmed
        send(RetryBegan)
        val choices = if (last != null && count.epoch > last.epoch) emptyMap() else open?.choices.orEmpty()
        send(if (shown.value == StoreState.NoRecord) CreateBegan else SaveBegan)
        val cleanup = attempt { follow.shown(view.record, count, chat) } ?: Cleanup.Unconfirmed
        if (cleanup == Cleanup.Done) cloud?.inboxView(view)
        val drawn = attempt { draw(view.record, choices) } ?: DID_NOT_LOAD
        send(if (drawn is Landed) drawn.copy(confirmed = true) else drawn)
        return cleanup
    }

    private suspend fun showWhatIsOnDisk(first: OpenRecord? = null) {
        val event = if (cloud?.session != null) null else attempt {
            val disk = file.read()
            if (first != null && first.session == null && first.choices == choices() && (disk as? RecordResult.Record)?.text == first.text) {
                moved(Landed(first))
            } else found(disk, open)
        }
        if (cloud != null && event is Landed) {
            val seen = event.record.seen
            val last = attempt { file.counted() }
            if (last != null && last.epoch > seen.epoch) {
                send(DID_NOT_LOAD)
                attempt { cloud.visible() }
                return
            }
            if (last != null && last.epoch < seen.epoch) {
                attempt { retryCleanup(event.record) }
                return send(attempt { draw(event.record.text, emptyMap()) } ?: DID_NOT_LOAD)
            }
        }
        send(event ?: DID_NOT_LOAD)
    }

    /** A native library that will not load throws an Error, not an Exception. */
    private suspend fun openedEngine(id: String): Pair<Running, OpenRecord?>? = try {
        val ports = cloud?.ports ?: EnginePorts()
        val download = runCatching {
            updates()?.let { downloaded(id, ports, if (file.firstRunUnderWay()) it.duringFirstRun() else it) }
        }.getOrElse { if (it is CancellationException) throw it else null }
        download ?: (Running(openEngine(ports), reopen = { openEngine(ports) }) to null)
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Throwable) {
        null
    }

    private suspend fun downloaded(id: String, ports: EnginePorts, boot: EngineBoot, above: Long = 0): Pair<Running, OpenRecord?>? {
        val disk = file.read()
        if (disk == RecordResult.DidNotLoad || disk == RecordResult.Damaged) return null
        val choices = choices()
        val now = Instant.now()
        suspend fun screen(host: EngineHost, text: String): OpenRecord {
            val made = draw(text, choices, EngineClient(host, id), now)
            check(made is Landed && made.record.health.screen.plan.planned())
            return made.record
        }
        val bundledOpens: suspend () -> Boolean = {
            disk is RecordResult.Record && boot.bundledOpens { screen(it, disk.text) }
        }
        return boot.downloaded(ports, bundledOpens, above) { host ->
            if (disk is RecordResult.Record) screen(host, disk.text) else {
                screen(host, checkNotNull(newRecord(EngineClient(host, id))))
                null
            }
        }
    }

    /** A throw may come before the write or after it, so the file then says which record is open. */
    private suspend fun inTurn(onThrow: SaveResult = SaveResult.NotSaved(), work: suspend () -> SaveResult): SaveResult = turn {
        attempt(work) ?: onThrow.also { showWhatIsOnDisk() }
    }

    /** `work` must not throw: that would end every later turn. */
    private suspend fun <T> turn(work: suspend () -> T): T {
        val answer = CompletableDeferred<T>()
        turns.trySend { answer.complete(watched(work)) }
        return answer.await()
    }

    /** Reminders follow every change of what is shown, one the cloud brought included. */
    private suspend fun <T> watched(work: suspend () -> T): T {
        val before = shown.value
        val result = work()
        if (before !== shown.value) refreshReminders()
        return result
    }

    /** `work` sends what it saved. When it sends nothing, the record it had is Ready again. */
    private suspend fun change(onThrow: SaveResult = SaveResult.NotSaved(), work: suspend (OpenRecord) -> SaveResult): SaveResult = inTurn(onThrow) {
        send(SaveBegan)
        when (val now = shown.value) {
            is StoreState.Saving -> work(now.record).also { (shown.value as? StoreState.Saving)?.let { send(Landed(it.record)) } }
            is Closed -> SaveResult.Refused(now.words, null)
            else -> SaveResult.NotSaved()
        }
    }

    private suspend fun written(result: RecordResult, next: OpenRecord, before: OpenRecord?): SaveResult {
        send(if (result is RecordResult.NotSaved) found(result.onDisk, before) else Landed(next, confirmed = result == RecordResult.Saved))
        return when (result) {
            is RecordResult.NotSaved -> SaveResult.NotSaved(result.reason)
            RecordResult.WrittenNotConfirmed -> SaveResult.NotConfirmed
            else -> SaveResult.Saved
        }
    }

    private suspend fun found(onDisk: RecordResult.OnDisk, known: OpenRecord?): StoreEvent = when (onDisk) {
        RecordResult.Absent -> FoundNone
        RecordResult.Damaged -> CannotOpen(Closed(Why.Damaged))
        RecordResult.DidNotLoad -> DID_NOT_LOAD
        is RecordResult.Record -> if (known != null && onDisk.text == known.text && known.session == cloud?.session) Landed(known) else read(onDisk.text, confirmed = if (known == null) null else false)
    }

    private fun choices() = file.unitChoices()?.let { runCatching { Json.decodeFromString<Map<String, String>>(it) }.getOrNull() }.orEmpty()

    /** One found in place of the record that was open is not confirmed: this store did not see it reach the disk. */
    private suspend fun read(text: String, confirmed: Boolean?): StoreEvent {
        val choices = choices()
        val drawn = when (val made = draw(text, choices)) {
            is Landed -> made.copy(confirmed = confirmed)
            else -> return made
        }
        return moved(drawn)
    }

    private fun moved(drawn: Landed): Landed {
        val record = drawn.record
        val moved = record.health.screen.movedRecord?.takeUnless { running.awaitingFrame() } ?: return drawn
        val result = file.replace(moved, over = record.text)
        return if (result is RecordResult.NotSaved) drawn else Landed(OpenRecord(moved, record.health, record.choices, record.session), confirmed = result == RecordResult.Saved)
    }

    private suspend fun draw(text: String, choices: Map<String, String>, client: EngineClient = engine, now: Instant = Instant.now()): StoreEvent {
        val answer = client.screen(text, now, choices, market.country())
        val health = answer.valueOrNull()?.let { healthOf(it, live != null) } ?: return CannotOpen(closed(answer))
        return Landed(OpenRecord(text, Health(health.screen, health.lines, client.words), choices, cloud?.session))
    }

    private fun closed(answer: EngineResult<*>): Closed {
        val failure = (answer as? EngineResult.Failure)?.failure
        return when {
            failure is EngineFailure.Refused && failure.reason == RefusalReason.RECORD_TOO_NEW -> Closed(Why.Newer, failure.message)
            failure is EngineFailure.Refused -> Closed(Why.Damaged, failure.message)
            failure is EngineFailure.Failed && failure.reason == FailedReason.INVALID_RECORD -> Closed(Why.Damaged)
            else -> Closed(Why.DidNotLoad)
        }
    }

    private suspend fun newRecord(client: EngineClient = engine): String? {
        val now = Instant.now()
        val made = client.newRecord(now, Locale.getDefault(), ZoneId.systemDefault().id) ?: return null
        val units = phoneUnits(client) ?: return made
        return client.edit(made, EngineEdit.Units(units), Seen("", 0, units, "", emptyMap()), now).valueOrNull()?.record
    }

    private suspend fun phoneUnits(client: EngineClient = engine): String? = client.phoneUnitSystem(Locale.getDefault(), ZoneId.systemDefault().id)

    private fun send(event: StoreEvent) {
        val next = transition(shown.value, event)
        if (::running.isInitialized && (next is Closed || next == StoreState.NoRecord)) running.defer()
        if (event is Landed && next is StoreState.Ready && open != null && open?.text != next.record.text) runCatching { changed(false) }
        val session = open?.session
        shown.value = next
        if (session != open?.session) runCatching { inbox?.reset() }
    }

    internal fun awaitingFrame(health: Health) =
        open?.health === health && running.awaitingFrame() && health.screen.plan.planned()

    internal fun frameDrawn(health: Health) {
        if (awaitingFrame(health)) enqueue { if (awaitingFrame(health)) running.drawn() }
    }

    private companion object {
        val DID_NOT_LOAD = CannotOpen(Closed(Why.DidNotLoad))
    }
}

/** What the person was changing is no longer as they saw it. */
class RecordChanged : Exception()

val RecordStore.open: OpenRecord? get() = (state.value as? StoreState.Open)?.record

internal fun interface Market {
    fun country(): String?
}

/** Null when `work` threw. */
internal suspend fun <T> attempt(work: suspend () -> T): T? = try {
    work()
} catch (stopped: CancellationException) {
    throw stopped
} catch (_: Exception) {
    null
}
