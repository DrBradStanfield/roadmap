package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingAnswerResult
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreState

typealias Judge = suspend (Question) -> OnboardingAnswerResult?

/** Does what `question` asked for, and answers what came of it. */
suspend fun RecordStore.carryOut(effect: QuestionEffect, question: Question, judge: Judge): QuestionEvent = when (effect) {
    QuestionEffect.Judge -> QuestionEvent.Answered(question.revision, judge(question))
    QuestionEffect.SaveAnswer -> judge(question)?.takeIf { it.canContinue }?.edit.let { edit ->
        if (edit?.isSuccess == true) put(edit.getOrNull(), question) else QuestionEvent.Failed(SharedWords.NOT_SAVED, open ?: question.record)
    }
    is QuestionEffect.SwitchUnits -> QuestionEvent.UnitsSwitched(question.revision, questions.switched(question, effect.us))
    is QuestionEffect.Replace -> put(effect.edit, question)
}

/** With no edit the record holds the answer already. */
private suspend fun RecordStore.put(edit: EngineEdit?, question: Question): QuestionEvent {
    val result = if (edit == null) SaveResult.Saved else save(edit, question.record.seen)
    val now = open ?: question.record
    return when (result) {
        SaveResult.Saved -> QuestionEvent.Saved(now)
        is SaveResult.Refused -> QuestionEvent.Failed(result.words, now, result.existingId?.let { id -> (edit as? EngineEdit.Add)?.let { EngineEdit.Correct(id, it.value) } })
        else -> QuestionEvent.Failed(SharedWords.NOT_SAVED, now)
    }
}

val RecordStore.open: OpenRecord? get() = (state.value as? StoreState.Open)?.record
