package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.ChatEditsPreview
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.FailedReason
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.RefusalReason
import com.drstanfield.healthroadmap.bridge.RemoveValueAnswer
import com.drstanfield.healthroadmap.chat.ChatHistory
import com.drstanfield.healthroadmap.chat.ChatLine
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.engineupdates.EngineBoot
import com.drstanfield.healthroadmap.engineupdates.Running
import com.drstanfield.healthroadmap.engineupdates.Update
import com.drstanfield.healthroadmap.engineupdates.UpdateLoop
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
import com.drstanfield.healthroadmap.reminders.Reminders
import com.drstanfield.healthroadmap.supplements.SupplementEngine
import com.drstanfield.healthroadmap.values.MoveResult
import com.drstanfield.healthroadmap.values.ValueEngine
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

/**
 * Holds the record, and changes it one turn at a time in the order asked.
 * Its scope is its own: a caller that goes away stops waiting, and its save still finishes.
 */
class RecordStore internal constructor(
    private val file: RecordFile,
    box: Dropbox?,
    internal val reminders: Reminders?,
    private val updates: () -> EngineBoot? = { null },
    internal val updater: UpdateLoop? = null,
    private val openEngine: suspend (EnginePorts) -> EngineHost,
) {
    constructor(file: RecordFile, reminders: Reminders? = null, open: suspend () -> EngineHost) : this(file, null, reminders, openEngine = { open() })
    internal constructor(box: Dropbox, reminders: Reminders? = null, open: suspend (EnginePorts) -> EngineHost) : this(box.file, box, reminders, openEngine = open)

    private lateinit var running: Running

    private val scope = CoroutineScope(Dispatchers.IO)
    private val shown = MutableStateFlow<StoreState>(StoreState.Opening)
    val state: StateFlow<StoreState> = shown.asStateFlow()
    private val turns = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private lateinit var engine: EngineClient

    private val guide = MutableStateFlow<Tour>(Tour.New)
    val tour = guide.asStateFlow()
    internal var eraseCount = 0L
        private set

    val eraser = Eraser(::erase)
    private val cloud = box?.let { CloudConnection(it, scope, ::enqueue, ::showCloud, ::showPhone) }
    internal val syncStatus: Flow<CloudStep.Status> = cloud?.status?.asSharedFlow() ?: emptyFlow()
    internal val connectionRefused: Flow<String> = cloud?.refused ?: emptyFlow()

    internal suspend fun beginDropbox(): String? = turn {
        if (eraser.state.value == Erase.Idle && shown.value !is Closed) attempt { cloud?.begin() } else null
    }

    private fun enqueue(work: suspend () -> Unit) {
        turns.trySend { watched { attempt(work) } }
    }

    internal suspend fun foreground(quiet: () -> Boolean) {
        val loop = updater ?: return
        val boot = attempt { updates()?.foreground() } ?: return
        loop.run(
            newer = { turn { ::running.isInitialized && attempt { boot.newer(running.version) } == true } },
            swap = { job ->
                if (withContext(Dispatchers.Main) { quiet() }) withContext(NonCancellable) { swap(boot, loop, job, quiet) }
            },
        )
    }

    internal suspend fun swap(boot: EngineBoot, loop: UpdateLoop, job: Job, quiet: () -> Boolean) = turn {
        val ready = shown.value as? StoreState.Ready ?: return@turn
        if (loop.state.value !is Update.Waiting || !ready.confirmed || running.awaitingFrame()) return@turn
        if (file.firstRunUnderWay() || cloud?.phoneOnly == false) return@turn
        val old = running
        val id = file.deviceId() ?: return@turn
        if ((file.read() as? RecordResult.Record)?.text != ready.record.text) return@turn
        withContext(Dispatchers.Main) {
            if (job.isActive && quiet() && eraser.state.value == Erase.Idle && old.host.freeze()) {
                loop.send(Update.Action.Freeze)
            }
        }
        if (loop.state.value != Update.Frozen) return@turn
        old.host.retire()
        loop.send(Update.Action.Retire)
        replaceHost(boot, old, ready.record, id, job)
        loop.send(Update.Action.Finish)
    }

    private suspend fun replaceHost(boot: EngineBoot, old: Running, before: OpenRecord, id: String, job: Job) {
        val ports = cloud?.ports ?: EnginePorts()
        val next = if (job.isActive) runCatching { downloaded(id, ports, boot, old.version) }.getOrNull() else null
        send(SaveBegan)
        val drawn = next?.second
        if (next != null && drawn != null && drawn.text == before.text && job.isActive) {
            running = next.first
            engine.replace(running.host)
            send(Landed(drawn))
        } else {
            next?.first?.let {
                it.defer()
                it.host.discard()
            }
            val back = runCatching { old.reopen() }.getOrNull()
            if (back == null) send(DID_NOT_LOAD) else {
                running = Running(back, old.version, old.reopen)
                engine.replace(back)
                send(Landed(before))
            }
        }
    }

    internal fun hidden() = enqueue { cloud?.hidden() }

    init {
        scope.launch {
            guide.value = tourTransition(guide.value, TourEvent.Read(file.tourMark()))
            open()
            reminders?.restore(file)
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
    suspend fun save(seen: Seen, edit: suspend (OpenRecord) -> Result<EngineEdit?>): SaveResult = save(seen, switching = false) { record, epoch ->
        edit(record).fold({ if (it == null) Made(record.text) else made(record, it, seen, epoch) }, { Made(null, if (it is RecordChanged) SaveResult.Refused(SharedWords.CHANGED, null) else null) })
    }

    /** For an answer the page found in the record already. */
    suspend fun confirm(seen: Seen): SaveResult = change { record -> if (seen.session == record.session && seen.erase == record.seen.erase) held(record) else SaveResult.Refused(SharedWords.CHANGED, null) }

    private suspend fun made(record: OpenRecord, edit: EngineEdit, seen: Seen, epoch: Long): Made {
        val made = if (record.session == null) engine.edit(record.text, edit, seen, Instant.now(), epoch) else engine.cloudEdit(edit, seen)
        return when (made) {
            is EngineResult.Answer -> Made(made.value.record)
            is EngineResult.Failure -> Made(null, (made.failure as? EngineFailure.Refused)?.let { SaveResult.Refused(it.message, it.existingId) })
            else -> Made(null)
        }
    }

    suspend fun preview(record: OpenRecord, from: String, to: String) = engine.moveTest(record.text, record.seen) {
        put("kind", "preview")
        put("from", from)
        put("to", to)
    }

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
            when (answer) {
                is MoveTestAnswer.Saved -> Made(answer.record)
                is MoveTestAnswer.Changed -> Made(null, SaveResult.Refused(answer.message, null))
                is MoveTestAnswer.Invalid -> {
                    refusal = MoveResult.Invalid(answer.reason, answer.message)
                    Made(null, SaveResult.Refused(answer.message, null))
                }
                else -> Made(null)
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
        Made((answer as? RemoveValueAnswer.Saved)?.record, (answer as? RemoveValueAnswer.Changed)?.let { SaveResult.Refused(it.message, null) })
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
    private class Made(val record: String?, val refused: SaveResult.Refused? = null, val commit: (() -> Unit) -> Unit = { it() })

    private suspend fun save(seen: Seen, switching: Boolean = false, tours: Boolean = true, make: suspend (OpenRecord, epoch: Long) -> Made): SaveResult = change { record ->
        val first = put(seen, switching, tours, record, make)
        val others = (shown.value as? StoreState.Ready)?.record
        // Another writer changed the file first, so the edit is worked out once more on what it wrote.
        if (first is SaveResult.NotSaved && others != null && others !== record) {
            send(SaveBegan)
            put(seen, switching, tours, others, make)
        } else {
            first
        }
    }

    private suspend fun put(seen: Seen, switching: Boolean, tours: Boolean, record: OpenRecord, make: suspend (OpenRecord, Long) -> Made): SaveResult {
        if (seen.session != record.session || record.session != cloud?.session) return SaveResult.Refused(SharedWords.CHANGED, null)
        // The engine compares epochs only. No record is at -1, so it refuses another erase identity in its own words.
        val epoch = if (seen.erase == record.seen.erase) seen.epoch else -1L
        val made = make(record, epoch)
        val next = made.record ?: return made.refused ?: SaveResult.NotSaved()
        if (next == record.text) return held(record)
        val drawn = draw(next, if (switching) emptyMap() else record.choices)
        val result = when {
            record.session != null -> {
                send(drawn)
                SaveResult.Saved
            }
            drawn !is Landed -> return SaveResult.NotSaved()
            else -> written(cloud?.replace(next, record.text, made.commit) ?: file.replace(next, record.text, made.commit), drawn.record, record)
        }
        if (result !is SaveResult.NotSaved) {
            if (tours && guide.value is Tour.Active && !file.firstRunUnderWay()) advance(TourEvent.Saved)
            if (switching) file.keepUnitChoices("{}")
            cloud?.edited()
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
        if (cloud != null && attempt { cloud.allowErase() } != true) return@turn EraseEvent.Ended(EraseOutcome.NotSaved)
        val before = open
        send(SaveBegan)
        val erased = attempt {
            EraseTurn(file, engine, { (draw(it, emptyMap()) as? Landed)?.record }, ::clearReminders, { newRecord() }).run(ask, before?.seen?.units ?: phoneUnits())
        } ?: Erased(EraseOutcome.NotSaved)
        if (erased.record != null) guide.value = tourTransition(guide.value, TourEvent.Erased)
        when {
            erased.record != null -> send(StoreEvent.Erased(erased.record, confirmed = (erased.answer as? EraseEvent.Ended)?.outcome in setOf(EraseOutcome.Deleted, EraseOutcome.ChatPending)))
            before != null -> send(erased.onDisk?.let { attempt { found(it, before) } ?: DID_NOT_LOAD } ?: Landed(before))
        }
        erased.answer
    }

    private fun clearReminders(): Boolean {
        if (!file.clearReminders()) return false
        eraseCount++
        reminders?.erase(eraseCount)
        return true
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
            val answer = if (text != null && (newer || text == open?.text)) engine.reminders(text, Instant.now()) else null
            target.refresh(file, eraseCount, event, if (newer) null else answer?.valueOrNull(),
                (answer as? EngineResult.Failure)?.reminderEpoch, text, restore)
        } ?: target.cancel()
    }

    /** Answered after every save asked for before it. */
    suspend fun firstRunUnderWay(): Boolean = turn(file::firstRunUnderWay)

    suspend fun beginFirstRun(): Boolean = turn(file::beginFirstRun)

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
    suspend fun resume() {
        enqueue { if (shown.value !is Closed) cloud?.visible() }
        when (state.value) {
            is Closed -> inTurn {
                send(RetryBegan)
                if (shown.value == StoreState.Opening) open() else refreshReminders()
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
        file.finishChatErase()
        val id = file.deviceId() ?: return send(DID_NOT_LOAD)
        val first = if (::engine.isInitialized) null else {
            val (selected, drawn) = openedEngine(id) ?: return send(DID_NOT_LOAD)
            running = selected
            engine = EngineClient(running.host, id)
            drawn
        }
        if (cloud != null && attempt { cloud.start(engine) } != true) return send(DID_NOT_LOAD)
        val disk = file.read()
        if (first != null && first.session == cloud?.session && first.choices == choices() && (disk as? RecordResult.Record)?.text == first.text) {
            send(attempt { moved(Landed(first)) } ?: DID_NOT_LOAD)
        } else send(attempt { found(disk, open) } ?: DID_NOT_LOAD)
        if (shown.value !is Closed) attempt { cloud?.visible() }
    }

    private suspend fun showPhone() {
        send(SaveBegan)
        showWhatIsOnDisk()
    }

    private suspend fun showCloud(text: String) {
        val choices = open?.choices ?: emptyMap()
        send(if (shown.value == StoreState.NoRecord) CreateBegan else SaveBegan)
        val drawn = attempt { draw(text, choices) } ?: DID_NOT_LOAD
        send(if (drawn is Landed) drawn.copy(confirmed = true) else drawn)
    }

    private suspend fun showWhatIsOnDisk() = send(attempt { found(file.read(), (shown.value as? StoreState.Open)?.record) } ?: DID_NOT_LOAD)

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

    /** Null when `work` threw. */
    private suspend fun <T> attempt(work: suspend () -> T): T? = try {
        work()
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        null
    }

    /** A throw may come before the write or after it, so the file then says which record is open. */
    private suspend fun inTurn(work: suspend () -> SaveResult): SaveResult = turn { attempt(work) ?: SaveResult.NotSaved().also { showWhatIsOnDisk() } }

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
    private suspend fun change(work: suspend (OpenRecord) -> SaveResult): SaveResult = inTurn {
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
        val answer = client.screen(text, now, choices)
        val health = answer.valueOrNull()?.let(::healthOf) ?: return CannotOpen(closed(answer))
        return Landed(OpenRecord(text, health, choices, cloud?.session))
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
        shown.value = next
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
