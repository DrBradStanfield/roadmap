package com.drstanfield.healthroadmap.screenings

import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.ScreeningMonths
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Adding and correcting a test, and the months offered, over health-core's own tables. */
class TestEntryTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private class Cases(val transitions: List<Transition>, val starts: List<Start>)

    @Serializable
    private class Transition(val name: String, val from: State, val event: Event, val to: State, val shown: String? = null, val busy: Boolean, val canSave: Boolean)

    @Serializable
    private class Start(val name: String, val start: New? = null, val edit: Old? = null, val to: State)

    @Serializable
    private class New(val methods: List<String>, val month: String)

    @Serializable
    private class Old(val method: String, val date: String, val result: String? = null)

    @Serializable
    private class At(val kind: String, val from: String? = null)

    @Serializable
    private class Draft(val method: String, val month: String, val result: String)

    @Serializable
    private class Landing(val ok: Boolean, val message: String? = null)

    @Serializable
    private class Event(val kind: String, val value: String? = null, val landing: Landing? = null)

    @Serializable
    private class State(val step: At, val draft: Draft, val message: String? = null) {
        val entry get() = TestEntry(
            when (step.kind) {
                "saving" -> Step.Saving
                "removing" -> Step.Removing(asked(checkNotNull(step.from)))
                "done" -> Step.Done
                else -> Step.At(asked(step.kind))
            },
            TestDraft(draft.method, draft.month, draft.result),
            message,
        )
    }

    private fun event(event: Event): TestEvent = when (event.kind) {
        "method" -> TestEvent.MethodPicked(checkNotNull(event.value))
        "month" -> TestEvent.MonthPicked(checkNotNull(event.value))
        "monthDone" -> TestEvent.MonthDone
        "monthAgain" -> TestEvent.MonthAgain
        "result" -> TestEvent.ResultPicked(checkNotNull(event.value))
        "save" -> TestEvent.Save
        "remove" -> TestEvent.Remove
        "landed" -> TestEvent.Saved(event.landing?.message)
        "removed" -> TestEvent.Removed(event.landing?.message)
        else -> error(event.kind)
    }

    /** Compares the parts, because an entry prints only its name. */
    private fun assertSame(name: String, expected: TestEntry, actual: TestEntry) = assertEquals(name, expected.run { listOf(step, draft.method, draft.month, draft.result, message) }, actual.run { listOf(step, draft.method, draft.month, draft.result, message) })

    @Test
    fun everyStepAnswersEveryEventAsHealthCoreDoes() {
        val cases = json.decodeFromString<Cases>(fixture("screening-test-sheet-cases.json"))
        assertTrue(cases.transitions.size > 100)
        for (case in cases.transitions) {
            val next = case.from.entry.on(event(case.event))
            assertSame(case.name, case.to.entry, next)
            assertEquals(case.name, listOf(case.shown?.takeIf { it != "done" }?.let(::asked), case.busy, case.canSave), listOf(next.shown, next.busy, next.canSave))
        }
        assertEquals(6, cases.starts.size)
        for (case in cases.starts) {
            val entry = case.start?.run { TestEntry.start(methods, month) } ?: checkNotNull(case.edit).run { TestEntry.editing(method, date, result) }
            assertSame(case.name, case.to.entry, entry)
        }
    }

    @Serializable
    private class Months(val cases: List<Case>)

    @Serializable
    private class Case(val name: String, val `when`: String, val stored: String, val min: String, val all: List<String>, val months: List<String>, val extra: String? = null)

    @Test
    fun theMonthsOfferedAreHealthCores() {
        val cases = json.decodeFromString<Months>(fixture("screening-month-choices-cases.json")).cases
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val expected = listOfNotNull(case.extra) + case.months
            assertEquals(case.name, expected, monthsOffered(case.all, case.stored, case.min))
            val field = FormField.Month("key", "label", case.stored, case.`when`, case.min.ifEmpty { null })
            val past = case.`when` == "past"
            val offered = ScreeningMonths(if (past) case.all else emptyList(), if (past) emptyList() else case.all).offered(field)
            assertEquals("${case.name}, on the phone", listOfNotNull(case.extra) + if (past) case.months.reversed() else case.months, offered)
        }
    }

    @Test
    fun aNewYearKeepsTheMonthOrTakesItsNearest() {
        val offered = listOf("2024-03-05", "2026-02", "2026-01", "2025-12", "2025-11", "2025-06")
        val table = listOf(
            Triple("", "2025", "2025"),
            Triple("2025", "2026", "2026"),
            Triple("2026-01", "2025", "2025-06"),
            Triple("2025-12", "2026", "2026-02"),
            Triple("2024-03-05", "2025", "2025-06"),
            Triple("2025-06", "2024", "2024-03-05"),
        )
        for ((picked, year, next) in table) assertEquals("$picked to $year", next, inYear(offered, picked, year))
    }

    private companion object {
        fun asked(name: String) = Asked.valueOf(name.uppercase())
    }

    private fun fixture(name: String) = checkNotNull(javaClass.getResource("/$name")).readText()
}
