package com.drstanfield.healthroadmap.screenings

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.ScreeningSeen
import com.drstanfield.healthroadmap.bridge.SheetChoices
import com.drstanfield.healthroadmap.bridge.SheetTest
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.entry.on
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.record.Seen

/** A month or number question as it was opened. `about` is the test on screen then, and `offered` the months it can be. */
class OpenField(val screening: String, val field: FormField, val offered: List<String>, val about: ScreeningSeen?, val seen: Seen) {
    /** A number starts empty, over the saved one. */
    fun asks() = FieldQuestion(this, if (field is FormField.Month) field.value else "")

    fun edit(answer: String) = EngineEdit.Screening(field.key, answer, about)

    /** The record still shows the test this asks about. */
    fun isAskedIn(health: Health): Boolean = health.lines.any { line ->
        (line.content as? Content.Screening)?.line?.let { it.id == screening && it.page?.seen == about } == true
    }
}

/** `text` is a month, a year alone until its month is picked, or a number as typed. */
data class FieldQuestion(val open: OpenField, val text: String, val turn: Turn = Turn()) : Unprinted()

sealed interface FieldEvent : EntryEvent.Typed {
    data class TextChanged(val text: String) : Unprinted(), FieldEvent
    data object Cleared : FieldEvent
}

fun FieldQuestion.on(event: EntryEvent): Pair<FieldQuestion, EntryEffect?> = when {
    event !is FieldEvent -> turn.on(event).let { (next, effect) -> copy(turn = next) to effect }
    !turn.open -> this to null
    event is FieldEvent.TextChanged -> if (event.text == text) this to null else copy(text = event.text, turn = turn.changed()) to EntryEffect.Judge
    else -> copy(turn = turn.saving()) to EntryEffect.SaveAnswer
}

/** A test as its page was opened. `editing` is the one to correct, or null to add one. */
class OpenTest(val screening: String, val question: String?, val choices: SheetChoices, val months: List<String>, val editing: SheetTest?, val seen: Seen) {
    fun edit(draft: TestDraft): EngineEdit = draft.run {
        if (editing == null) EngineEdit.ScreeningTest(screening, method, month, result) else EngineEdit.ScreeningTestCorrect(editing.id, screening, method, month, result)
    }

    /** Opens on the newest month, as the iPhone's wheel does. */
    fun start(): TestEntry = editing?.run { TestEntry.editing(method, date, result) } ?: TestEntry.start(choices.methods.map { it.value }, months.firstOrNull().orEmpty())
}

/** An answer picked from a menu. With no edit it is the one shown already: saved as new, it could count for a later test than its own. */
class Pick(val edit: EngineEdit?, val seen: Seen)

/** What the person is doing on a screening's page. */
sealed interface Screenings {
    /** `words` say why the last answer was not saved, until they are read. */
    data class Idle(val words: String? = null) : Screenings
    data class Saving(val pick: Pick) : Unprinted(), Screenings
    data class Asking(val question: FieldQuestion) : Screenings
    data class Testing(val test: OpenTest, val entry: TestEntry) : Unprinted(), Screenings

    /** Asks before a test goes. */
    data class Removing(val test: OpenTest, val entry: TestEntry) : Unprinted(), Screenings
}

/** An answer that comes late names what it was for, and does nothing to anything opened since. */
sealed interface ScreeningsEvent {
    data class Picked(val pick: Pick) : Unprinted(), ScreeningsEvent
    data class PickLanded(val pick: Pick, val words: String?) : Unprinted(), ScreeningsEvent
    data class FieldOpened(val field: OpenField) : Unprinted(), ScreeningsEvent
    data class Answered(val field: OpenField, val event: EntryEvent) : Unprinted(), ScreeningsEvent
    data class TestOpened(val test: OpenTest) : Unprinted(), ScreeningsEvent
    data class Tested(val test: OpenTest, val event: TestEvent) : Unprinted(), ScreeningsEvent
    data object RemoveTapped : ScreeningsEvent
    data object Confirmed : ScreeningsEvent
    data object Closed : ScreeningsEvent

    /** The record was drawn again, perhaps with another test on the page. */
    data class Redrawn(val health: Health) : Unprinted(), ScreeningsEvent
    data object Erased : ScreeningsEvent
}

sealed interface ScreeningsEffect {
    data class Save(val pick: Pick) : Unprinted(), ScreeningsEffect
    data class Ask(val effect: EntryEffect, val question: FieldQuestion) : ScreeningsEffect
    data class SaveTest(val test: OpenTest, val draft: TestDraft) : Unprinted(), ScreeningsEffect
    data class RemoveTest(val test: OpenTest) : Unprinted(), ScreeningsEffect
}

fun transition(state: Screenings, event: ScreeningsEvent): Pair<Screenings, ScreeningsEffect?> = if (event == ScreeningsEvent.Erased) Screenings.Idle() to null else when (state) {
    is Screenings.Idle -> when (event) {
        is ScreeningsEvent.Picked -> Screenings.Saving(event.pick) to ScreeningsEffect.Save(event.pick)
        is ScreeningsEvent.FieldOpened -> event.field.asks().let { Screenings.Asking(it) to ScreeningsEffect.Ask(EntryEffect.Judge, it) }
        is ScreeningsEvent.TestOpened -> Screenings.Testing(event.test, event.test.start()) to null
        ScreeningsEvent.Closed -> Screenings.Idle() to null
        else -> state to null
    }
    is Screenings.Saving -> (if (event is ScreeningsEvent.PickLanded && event.pick === state.pick) Screenings.Idle(event.words) else state) to null
    is Screenings.Asking -> state.on(event)
    is Screenings.Testing -> when {
        event == ScreeningsEvent.Closed && !state.entry.busy -> Screenings.Idle() to null
        event == ScreeningsEvent.RemoveTapped && !state.entry.busy && state.test.editing != null -> Screenings.Removing(state.test, state.entry) to null
        event is ScreeningsEvent.Tested && event.test === state.test -> state.entry.on(event.event).let { next ->
            val saves = next.step == Step.Saving && !state.entry.busy
            (if (next.step == Step.Done) Screenings.Idle() else state.copy(entry = next)) to if (saves) ScreeningsEffect.SaveTest(state.test, next.draft) else null
        }
        else -> state to null
    }
    is Screenings.Removing -> when (event) {
        ScreeningsEvent.Confirmed -> Screenings.Testing(state.test, state.entry.on(TestEvent.Remove)) to ScreeningsEffect.RemoveTest(state.test)
        ScreeningsEvent.Closed -> Screenings.Testing(state.test, state.entry) to null
        else -> state to null
    }
}

/** A question about a test that is no longer on the page closes, so its answer cannot land on another. */
private fun Screenings.Asking.on(event: ScreeningsEvent): Pair<Screenings, ScreeningsEffect?> {
    val busy = question.turn.busy
    val told = (event as? ScreeningsEvent.Answered)?.takeIf { it.field === question.open }?.event
    val failed = told as? EntryEvent.Failed
    return when {
        event == ScreeningsEvent.Closed -> (if (busy) this else Screenings.Idle()) to null
        event is ScreeningsEvent.Redrawn -> (if (busy || question.open.isAskedIn(event.health)) this else Screenings.Idle()) to null
        told is EntryEvent.Saved -> (if (busy) Screenings.Idle() else this) to null
        busy && failed?.record != null && !question.open.isAskedIn(failed.record.health) -> Screenings.Idle(failed.words) to null
        told != null -> question.on(told).let { (next, effect) ->
            // The empty answer goes to the save alone. If that fails, the month is still picked, so Save cannot clear it.
            Screenings.Asking(next) to effect?.let { ScreeningsEffect.Ask(it, if (told == FieldEvent.Cleared) next.copy(text = "") else next) }
        }
        else -> this to null
    }
}
