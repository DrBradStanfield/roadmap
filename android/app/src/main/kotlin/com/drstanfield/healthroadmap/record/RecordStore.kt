package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.FailedReason
import com.drstanfield.healthroadmap.bridge.RefusalReason
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.health.RecordReader
import com.drstanfield.healthroadmap.health.healthOf
import com.drstanfield.healthroadmap.record.StoreEvent.CannotOpen
import com.drstanfield.healthroadmap.record.StoreEvent.CreateBegan
import com.drstanfield.healthroadmap.record.StoreEvent.FoundNone
import com.drstanfield.healthroadmap.record.StoreEvent.Landed
import com.drstanfield.healthroadmap.record.StoreEvent.SaveBegan
import com.drstanfield.healthroadmap.record.StoreState.Closed
import com.drstanfield.healthroadmap.record.StoreState.Why
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/**
 * Holds the record, and changes it one turn at a time in the order asked.
 * Its scope is its own: a caller that goes away stops waiting, and its save still finishes.
 */
class RecordStore(private val file: RecordFile, private val openEngine: suspend () -> EngineHost) {
    private val shown = MutableStateFlow<StoreState>(StoreState.Opening)
    val state: StateFlow<StoreState> = shown.asStateFlow()
    private val turns = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private lateinit var engine: EngineClient

    init {
        CoroutineScope(Dispatchers.IO).launch {
            open()
            for (turn in turns) turn()
        }
    }

    fun reader(record: OpenRecord) = RecordReader(engine, record)

    /** `seen` is what the sheet showed as it opened. */
    suspend fun save(edit: EngineEdit, seen: Seen): SaveResult = change { record ->
        val next = when (val made = engine.edit(record.text, edit, seen, Instant.now())) {
            is EngineResult.Answer -> made.value.record
            is EngineResult.Failure -> (made.failure as? EngineFailure.Refused)?.let { return@change SaveResult.Refused(it.message, it.existingId) }
            else -> null
        }
        if (next == record.text) return@change SaveResult.Saved
        val switching = edit is EngineEdit.Units
        val drawn = next?.let { draw(it, if (switching) emptyMap() else record.choices) } as? Landed ?: return@change SaveResult.NotSaved()
        written(file.replace(next, over = record.text), drawn.record, record).also {
            if (switching && it !is SaveResult.NotSaved) file.keepUnitChoices("{}")
        }
    }

    /** Shows one test in `system` on this phone only. Null goes back to the record's units. */
    suspend fun chooseUnits(metric: String, system: String?): SaveResult = change { record ->
        val choices = if (system == null) record.choices - metric else record.choices + (metric to system)
        val drawn = draw(record.text, choices)
        if (drawn !is Landed || !file.keepUnitChoices(Json.encodeToString(choices))) return@change SaveResult.NotSaved()
        send(drawn)
        SaveResult.Saved
    }

    /** Makes this phone's first record, in the phone's own units. Only where the store found none. */
    suspend fun create(): SaveResult = inTurn {
        send(CreateBegan)
        val state = shown.value
        if (state is Closed) return@inTurn SaveResult.Refused(state.words, null)
        if (state != StoreState.Opening) return@inTurn SaveResult.NotSaved()
        val text = newRecord()
        val drawn = text?.let { draw(it, emptyMap()) }
        if (drawn is Landed) return@inTurn written(file.create(text), drawn.record, null)
        send(FoundNone)
        SaveResult.NotSaved()
    }

    private suspend fun open() {
        file.cleanUp()
        val id = file.deviceId()
        val host = runCatching { openEngine() }.getOrNull()
        if (id == null || host == null) return send(CannotOpen(Closed(Why.DidNotLoad)))
        engine = EngineClient(host, id)
        send(found(file.read(), null))
    }

    private suspend fun inTurn(work: suspend () -> SaveResult): SaveResult {
        val answer = CompletableDeferred<SaveResult>()
        turns.trySend { answer.complete(work()) }
        return answer.await()
    }

    /** `work` sends what it saved. When it sends nothing, the old record is Ready again. */
    private suspend fun change(work: suspend (OpenRecord) -> SaveResult): SaveResult = inTurn {
        send(SaveBegan)
        when (val now = shown.value) {
            is StoreState.Saving -> work(now.record).also { send(Landed(now.record)) }
            is Closed -> SaveResult.Refused(now.words, null)
            else -> SaveResult.NotSaved()
        }
    }

    private suspend fun written(result: RecordResult, next: OpenRecord, before: OpenRecord?): SaveResult {
        send(if (result is RecordResult.NotSaved) found(result.onDisk, before) else Landed(next))
        return when (result) {
            is RecordResult.NotSaved -> SaveResult.NotSaved(result.reason)
            RecordResult.WrittenNotConfirmed -> SaveResult.NotConfirmed
            else -> SaveResult.Saved
        }
    }

    private suspend fun found(onDisk: RecordResult.OnDisk, known: OpenRecord?): StoreEvent = when (onDisk) {
        RecordResult.Absent -> FoundNone
        RecordResult.DidNotLoad -> CannotOpen(Closed(Why.DidNotLoad))
        is RecordResult.Record -> if (onDisk.text == known?.text) Landed(known) else read(onDisk.text)
    }

    private suspend fun read(text: String): StoreEvent {
        val choices = file.unitChoices()?.let { runCatching { Json.decodeFromString<Map<String, String>>(it) }.getOrNull() }.orEmpty()
        val drawn = draw(text, choices)
        val moved = (drawn as? Landed)?.record?.health?.screen?.movedRecord ?: return drawn
        return if (file.replace(moved, over = text) is RecordResult.NotSaved) drawn else Landed(OpenRecord(moved, drawn.record.health, choices))
    }

    private suspend fun draw(text: String, choices: Map<String, String>): StoreEvent {
        val answer = engine.screen(text, Instant.now(), choices)
        val health = answer.valueOrNull()?.let(::healthOf) ?: return CannotOpen(closed(answer))
        return Landed(OpenRecord(text, health, choices))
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

    private suspend fun newRecord(): String? {
        val now = Instant.now()
        val locale = Locale.getDefault()
        val zone = ZoneId.systemDefault().id
        val made = engine.newRecord(now, locale, zone) ?: return null
        val units = engine.phoneUnitSystem(locale, zone) ?: return made
        return engine.edit(made, EngineEdit.Units(units), Seen(0, units, "", emptyMap()), now).valueOrNull()?.record
    }

    private fun send(event: StoreEvent) {
        shown.value = transition(shown.value, event)
    }
}
