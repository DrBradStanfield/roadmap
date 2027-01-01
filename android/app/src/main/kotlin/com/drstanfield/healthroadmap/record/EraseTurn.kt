package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.FailedReason
import com.drstanfield.healthroadmap.bridge.RefusalReason
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.record.EraseOutcome.Deleted
import com.drstanfield.healthroadmap.record.EraseOutcome.NotConfirmed
import com.drstanfield.healthroadmap.record.EraseOutcome.NotRead
import com.drstanfield.healthroadmap.record.EraseOutcome.NotSaved
import java.time.Instant

/** What an erase came to. `record` is the empty one now on the file, and `onDisk` what a refused write found there. */
internal class Erased(val answer: EraseEvent, val record: OpenRecord? = null, val onDisk: RecordResult.OnDisk? = null) {
    constructor(outcome: EraseOutcome, record: OpenRecord? = null, onDisk: RecordResult.OnDisk? = null) : this(EraseEvent.Ended(outcome), record, onDisk)
}

/** One erase of the phone's file, in the store's own turn. The engine makes the erased record and says when a file is not one. */
internal class EraseTurn(
    private val file: RecordFile,
    private val engine: EngineClient,
    private val draw: suspend (String) -> OpenRecord?,
    private val clearPreferences: suspend () -> Boolean,
    private val newRecord: suspend () -> String?,
) {
    /** `units` are the ones the person has now, which outlive the erase. */
    suspend fun run(ask: RunErase, units: String?): Erased {
        val bytes = file.bytes() ?: return Erased(NotRead)
        val text = runCatching { bytes.decodeToString(throwOnInvalidSequence = true) }.getOrNull()
        val history = (file.chatOnDisk() as? RecordResult.Record)?.text
        val answer = text?.let { engine.erase(it, Instant.now(), history) }
        val damaged = answer == null || answer.saysInvalid
        if (damaged && ask.damaged == null) return Erased(EraseEvent.FoundDamaged(bytes))
        if (if (damaged) !bytes.contentEquals(ask.damaged) else ask.damaged != null) return Erased(NotRead)
        val empty = if (damaged) newRecord() else (answer?.valueOrNull() ?: return Erased(NotRead)).record
        val next = empty?.let { inUnits(it, units) } ?: return Erased(NotSaved)
        val erased = if (damaged) engine.erase(next.text, Instant.now(), history).valueOrNull() else answer?.valueOrNull()
        if (erased == null) return Erased(NotRead)
        return replace(next, bytes, erased.chatHistory.takeIf { erased.chatErased })
    }

    private val EngineResult<*>.saysInvalid: Boolean
        get() = when (val failure = (this as? EngineResult.Failure)?.failure) {
            is EngineFailure.Failed -> failure.reason == FailedReason.INVALID_RECORD
            is EngineFailure.Refused -> failure.reason == RefusalReason.INVALID_RECORD
            else -> false
        }

    private suspend fun inUnits(empty: String, units: String?): OpenRecord? {
        val drawn = draw(empty) ?: return null
        if (units == null || units == drawn.seen.units) return drawn
        return engine.edit(empty, EngineEdit.Units(units), drawn.seen, Instant.now()).valueOrNull()?.record?.let { draw(it) }
    }

    /** The first run's mark goes first, so a stop at any step never leaves an empty record without its questions. */
    private suspend fun replace(next: OpenRecord, over: ByteArray, history: String?): Erased {
        val marked = file.firstRunUnderWay()
        val choices = file.unitChoices()
        val tour = file.tourMark()
        val ready = (marked || file.beginFirstRun()) && file.keepUnitChoices("{}") && (tour.isEmpty() || file.clearTour())
        val result = if (ready && clearPreferences()) written(next.text, over, history) else null
        val cleared = file.finishChatErase()
        if (result == RecordResult.Saved) return Erased(if (cleared) Deleted else EraseOutcome.ChatPending, next)
        if (result == RecordResult.WrittenNotConfirmed) return Erased(if (cleared) NotConfirmed else EraseOutcome.BothPending, next)
        if (!marked) file.endFirstRun()
        if (tour.isNotEmpty()) file.keepTour(tour)
        choices?.let(file::keepUnitChoices)
        return Erased(NotSaved, onDisk = (result as? RecordResult.NotSaved)?.onDisk)
    }

    /** A throw may come before the write or after it, so the file says which. */
    private fun written(text: String, over: ByteArray, history: String?): RecordResult = try {
        file.replaceForErase(text, over, history)
    } catch (_: Exception) {
        file.read().let { if ((it as? RecordResult.Record)?.text == text) RecordResult.WrittenNotConfirmed else RecordResult.NotSaved(it) }
    }
}
