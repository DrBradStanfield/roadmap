package com.drstanfield.healthroadmap.screenings

import com.drstanfield.healthroadmap.entry.Unprinted

/** One test as it is added or corrected. Empty for what is not picked yet. `month` is YYYY-MM. */
data class TestDraft(val method: String, val month: String, val result: String) : Unprinted()

enum class Asked { METHOD, MONTH, RESULT }

sealed interface Step {
    data class At(val asked: Asked) : Step
    data object Saving : Step

    /** One that is refused goes back to `from`. */
    data class Removing(val from: Asked) : Step
    data object Done : Step
}

sealed interface TestEvent {
    data class MethodPicked(val method: String) : Unprinted(), TestEvent
    data class MonthPicked(val month: String) : Unprinted(), TestEvent
    data object MonthDone : TestEvent
    data object MonthAgain : TestEvent
    data class ResultPicked(val result: String) : Unprinted(), TestEvent
    data object Save : TestEvent
    data object Remove : TestEvent

    /** `refused` says why it was not saved, or is null. */
    data class Saved(val refused: String?) : Unprinted(), TestEvent
    data class Removed(val refused: String?) : Unprinted(), TestEvent
}

/** health-core's `screening-test-sheet.ts`, held to its `screening-test-sheet-cases.json`. */
data class TestEntry(val step: Step, val draft: TestDraft, val message: String? = null) : Unprinted() {
    /** Null once it is done. */
    val shown: Asked? get() = when (step) {
        is Step.At -> step.asked
        Step.Saving -> Asked.RESULT
        is Step.Removing -> step.from
        Step.Done -> null
    }
    val busy: Boolean get() = step == Step.Saving || step is Step.Removing
    val canSave: Boolean get() = step == Step.At(Asked.RESULT) && draft.result.isNotEmpty()

    companion object {
        /** A screening with one method does not ask which. */
        fun start(methods: List<String>, month: String) =
            if (methods.size == 1) at(Asked.MONTH, TestDraft(methods[0], month, "")) else at(Asked.METHOD, TestDraft("", month, ""))

        fun editing(method: String, month: String, result: String?) = at(Asked.RESULT, TestDraft(method, month, result.orEmpty()))

        private fun at(asked: Asked, draft: TestDraft) = TestEntry(Step.At(asked), draft)
    }
}

fun TestEntry.on(event: TestEvent): TestEntry = when (step) {
    Step.Done -> this
    Step.Saving -> if (event is TestEvent.Saved) landed(event.refused, Asked.RESULT) else this
    is Step.Removing -> if (event is TestEvent.Removed) landed(event.refused, step.from) else this
    is Step.At -> when (event) {
        TestEvent.Remove -> TestEntry(Step.Removing(step.asked), draft)
        is TestEvent.MethodPicked -> TestEntry(Step.At(Asked.MONTH), TestDraft(event.method, draft.month, ""))
        is TestEvent.MonthPicked -> copy(draft = draft.copy(month = event.month), message = null)
        TestEvent.MonthDone -> if (step.asked == Asked.MONTH && draft.method.isNotEmpty() && draft.month.isNotEmpty()) copy(step = Step.At(Asked.RESULT)) else this
        TestEvent.MonthAgain -> if (step.asked == Asked.RESULT) TestEntry(Step.At(Asked.MONTH), draft) else this
        is TestEvent.ResultPicked -> if (step.asked == Asked.RESULT) TestEntry(step, draft.copy(result = event.result)) else this
        TestEvent.Save -> if (canSave) TestEntry(Step.Saving, draft) else this
        is TestEvent.Saved, is TestEvent.Removed -> this
    }
}

private fun TestEntry.landed(refused: String?, from: Asked) = if (refused == null) copy(step = Step.Done) else TestEntry(Step.At(from), draft, refused)
