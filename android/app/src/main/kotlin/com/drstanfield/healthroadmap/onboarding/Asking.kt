package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.entry.carryOut
import com.drstanfield.healthroadmap.record.RecordStore

typealias Judge = suspend (Question) -> Verdict?

suspend fun RecordStore.carryOut(effect: EntryEffect, question: Question, judge: Judge): EntryEvent =
    carryOut(effect, question.revision, question.record.seen, { judge(question) }) { to ->
        QuestionEvent.UnitsSwitched(question.revision, questions.switched(question, to == US))
    }
