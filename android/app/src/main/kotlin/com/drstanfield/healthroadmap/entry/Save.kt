package com.drstanfield.healthroadmap.entry

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.problem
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
suspend fun RecordStore.saveOrConfirm(edit: EngineEdit?, seen: Seen): SaveResult = if (edit == null) confirm(seen) else save(edit, seen)

private suspend fun RecordStore.put(edit: EngineEdit?, seen: Seen): EntryEvent {
    val result = saveOrConfirm(edit, seen)
    return result.problem?.let { EntryEvent.Failed(it, open, (result as? SaveResult.Refused)?.existingId?.let { id -> replacing(edit, id) }) } ?: EntryEvent.Saved(open)
}

/** The number typed, put in place of the day's own. */
private suspend fun RecordStore.replacing(edit: EngineEdit?, id: String): EngineEdit? = when (edit) {
    is EngineEdit.Add -> EngineEdit.Correct(id, edit.value)
    is EngineEdit.LabAdd -> EngineEdit.Correct(id, edit.value)
    is EngineEdit.LabAddName -> EngineEdit.Correct(id, edit.value)
    is EngineEdit.BloodPressure -> open?.let { reader(it).pressureWith(id) }?.let { edit.copy(replace = true, seenIds = it) }
    else -> null
}

/** Null when the record holds the answer already, and a failure when the engine's edit cannot be read. */
val Verdict.edit: Result<EngineEdit?> get() = runCatching { editJson?.let { Json.decodeFromString(EngineEdit.serializer(), it) } }
