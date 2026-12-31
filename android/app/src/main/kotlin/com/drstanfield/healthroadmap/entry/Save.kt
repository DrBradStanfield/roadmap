package com.drstanfield.healthroadmap.entry

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.open
import kotlinx.serialization.json.Json

/** Does what the answer of `revision` asked for, and says what came of it. A save reads the number in `seen`. */
suspend fun RecordStore.carryOut(
    effect: EntryEffect,
    revision: Int,
    seen: Seen,
    judge: suspend () -> Verdict?,
    switchUnits: suspend (to: String) -> EntryEvent,
): EntryEvent = when (effect) {
    EntryEffect.Judge -> EntryEvent.Answered(revision, judge())
    EntryEffect.SaveAnswer -> judge().let { answer ->
        val edit = answer?.takeIf { it.canSave }?.edit
        if (edit?.isSuccess == true) put(edit.getOrNull(), seen) else EntryEvent.Failed(answer?.message ?: SharedWords.NOT_SAVED, open)
    }
    is EntryEffect.SwitchUnits -> switchUnits(effect.to)
    is EntryEffect.Replace -> put(effect.edit, seen)
}

/** With no edit the record holds the answer already. */
private suspend fun RecordStore.put(edit: EngineEdit?, seen: Seen): EntryEvent = when (val result = if (edit == null) SaveResult.Saved else save(edit, seen)) {
    SaveResult.Saved -> EntryEvent.Saved(open)
    is SaveResult.Refused -> EntryEvent.Failed(result.words, open, result.existingId?.let { edit?.onto(it) })
    else -> EntryEvent.Failed(SharedWords.NOT_SAVED, open)
}

/** The number typed, put in place of the day's own. */
private fun EngineEdit.onto(id: String): EngineEdit.Correct? = when (this) {
    is EngineEdit.Add -> EngineEdit.Correct(id, value)
    is EngineEdit.LabAdd -> EngineEdit.Correct(id, value)
    else -> null
}

/** Null when the record holds the answer already, and a failure when the engine's edit cannot be read. */
val Verdict.edit: Result<EngineEdit?> get() = runCatching { editJson?.let { Json.decodeFromString(EngineEdit.serializer(), it) } }
