package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.entry.on
import com.drstanfield.healthroadmap.record.OpenRecord

/** One question on screen. `record` is the one it was asked over, whatever is saved since. */
data class Question(val step: OnboardingPlanPage, val record: OpenRecord, val draft: Draft, val turn: Turn = Turn()) : Unprinted() {
    val typed: Typed get() = draft.typed(step)
    val revision: Int get() = turn.revision
    val entry: Entry get() = turn.entry
    val busy: Boolean get() = turn.busy
    val canContinue: Boolean get() = turn.canSave

    /** The next question, or an earlier one. */
    fun moved(to: OnboardingPlanPage, over: OpenRecord = record) = copy(step = to, record = over, turn = turn.changed())
}

/** A page that slides away can still send a tap, so what the person does names its question or revision. */
sealed interface QuestionEvent : EntryEvent.Typed {
    data class SexChosen(val sex: String) : Unprinted(), QuestionEvent
    data class BirthPicked(val birth: Birth) : QuestionEvent
    data class BoxChanged(val step: OnboardingPlanPage, val box: Box) : QuestionEvent
    data class UnitsTapped(val step: OnboardingPlanPage, val us: Boolean) : QuestionEvent
    data class UnitsSwitched(val revision: Int, val typed: Typed?) : QuestionEvent
}

fun Question.on(event: EntryEvent): Pair<Question, EntryEffect?> = when (event) {
    is QuestionEvent -> if (turn.open) changedBy(event) else this to null
    else -> turn.on(event).let { (next, effect) -> copy(record = (event as? EntryEvent.Failed)?.record?.takeIf { busy } ?: record, turn = next) to effect }
}

private fun Question.changedBy(event: QuestionEvent): Pair<Question, EntryEffect?> = when (event) {
    is QuestionEvent.SexChosen -> if (step == OnboardingPlanPage.SEX) copy(draft = draft.copy(sex = event.sex), turn = turn.saving()) to EntryEffect.SaveAnswer else this to null
    is QuestionEvent.BirthPicked -> if (step == OnboardingPlanPage.BIRTH) changed(draft.copy(birth = event.birth)) else this to null
    is QuestionEvent.BoxChanged -> if (step == event.step && event.box != typed.box) changed(draft.with(step, typed.copy(box = event.box, edited = true))) else this to null
    is QuestionEvent.UnitsTapped -> if (step == event.step) changed(draft).first to EntryEffect.SwitchUnits(systemOf(event.us)) else this to null
    is QuestionEvent.UnitsSwitched -> if (revision == event.revision) changed(event.typed?.let { draft.with(step, it) } ?: draft) else this to null
}

private fun Question.changed(draft: Draft) = copy(draft = draft, turn = turn.changed()) to EntryEffect.Judge
