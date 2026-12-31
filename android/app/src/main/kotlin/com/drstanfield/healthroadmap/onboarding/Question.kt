package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingAnswerResult
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.record.OpenRecord
import kotlinx.serialization.json.Json

/** One question on screen. `record` is the one it was asked over, whatever is saved since. Any change to the draft is a new `revision`. */
data class Question(val step: OnboardingPlanPage, val record: OpenRecord, val draft: Draft, val revision: Int = 0, val entry: Entry = Entry.Waiting()) {
    val typed: Typed get() = draft.typed(step)
    val busy: Boolean get() = entry == Entry.Saving
    val canContinue: Boolean get() = (entry as? Entry.Judged)?.answer?.canContinue == true

    /** A data class would print the answers. */
    override fun toString() = "Question"
}

sealed interface Entry {
    /** The engine has not answered for this revision. `words` say why the last save failed. */
    data class Waiting(val words: String? = null) : Entry

    /** `answer` is null when the engine could not give one. */
    data class Judged(val answer: OnboardingAnswerResult?, val words: String? = null) : Entry

    data object Saving : Entry

    /** The day holds a value already. `replace` corrects it to the one typed. */
    data class Occupied(val replace: EngineEdit.Correct) : Entry
}

/** A page that slides away can still send a tap, so what the person does names its question or revision. */
sealed interface QuestionEvent {
    data class SexChosen(val sex: String) : QuestionEvent
    data class BirthPicked(val birth: Birth) : QuestionEvent
    data class BoxChanged(val step: OnboardingPlanPage, val box: Box) : QuestionEvent
    data class UnitsTapped(val step: OnboardingPlanPage, val us: Boolean) : QuestionEvent
    data class UnitsSwitched(val revision: Int, val typed: Typed?) : QuestionEvent
    data class Answered(val revision: Int, val answer: OnboardingAnswerResult?) : QuestionEvent
    data class Continued(val revision: Int) : QuestionEvent
    data object Replaced : QuestionEvent
    data object Declined : QuestionEvent

    /** `record` is the one now open. */
    data class Saved(val record: OpenRecord) : QuestionEvent
    data class Failed(val words: String, val record: OpenRecord, val replace: EngineEdit.Correct? = null) : QuestionEvent
}

sealed interface QuestionEffect {
    data object Judge : QuestionEffect

    /** The draft is judged once more as it is saved: an answer left overnight belongs to the day it is given. */
    data object SaveAnswer : QuestionEffect
    data class SwitchUnits(val us: Boolean) : QuestionEffect
    data class Replace(val edit: EngineEdit.Correct) : QuestionEffect
}

fun Question.on(event: QuestionEvent): Pair<Question, QuestionEffect?> = when {
    entry == Entry.Saving -> when (event) {
        is QuestionEvent.Failed -> when {
            event.replace != null -> copy(record = event.record, entry = Entry.Occupied(event.replace)) to null
            else -> copy(record = event.record).changed(draft, event.words)
        }
        else -> this to null
    }
    entry is Entry.Occupied -> when (event) {
        QuestionEvent.Replaced -> saving(QuestionEffect.Replace(entry.replace))
        QuestionEvent.Declined -> changed(draft)
        else -> this to null
    }
    else -> when (event) {
        is QuestionEvent.SexChosen -> if (step == OnboardingPlanPage.SEX) copy(draft = draft.copy(sex = event.sex)).saving(QuestionEffect.SaveAnswer) else this to null
        is QuestionEvent.BirthPicked -> if (step == OnboardingPlanPage.BIRTH) changed(draft.copy(birth = event.birth)) else this to null
        is QuestionEvent.BoxChanged -> if (step == event.step && event.box != typed.box) changed(draft.with(step, typed.copy(box = event.box, edited = true))) else this to null
        is QuestionEvent.UnitsTapped -> if (step == event.step) changed(draft).first to QuestionEffect.SwitchUnits(event.us) else this to null
        is QuestionEvent.UnitsSwitched -> if (revision == event.revision) changed(event.typed?.let { draft.with(step, it) } ?: draft) else this to null
        is QuestionEvent.Answered -> if (revision == event.revision && entry is Entry.Waiting) copy(entry = Entry.Judged(event.answer, entry.words)) to null else this to null
        is QuestionEvent.Continued -> if (revision == event.revision && canContinue) saving(QuestionEffect.SaveAnswer) else this to null
        else -> this to null
    }
}

/** Null when the record holds the answer already, and a failure when the engine's edit cannot be read. */
val OnboardingAnswerResult.edit: Result<EngineEdit?> get() = runCatching { editJson?.let { Json.decodeFromString(EngineEdit.serializer(), it) } }

private fun Question.changed(draft: Draft, words: String? = null) = copy(draft = draft, revision = revision + 1, entry = Entry.Waiting(words)) to QuestionEffect.Judge

private fun Question.saving(effect: QuestionEffect) = copy(revision = revision + 1, entry = Entry.Saving) to effect
