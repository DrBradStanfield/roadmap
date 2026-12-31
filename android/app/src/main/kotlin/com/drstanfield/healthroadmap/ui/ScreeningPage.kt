package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.ScreeningPage
import com.drstanfield.healthroadmap.bridge.SheetTest
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.Reading
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.words
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.screenings.OpenField
import com.drstanfield.healthroadmap.screenings.OpenTest
import com.drstanfield.healthroadmap.screenings.Pick
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent
import com.drstanfield.healthroadmap.screenings.key
import com.drstanfield.healthroadmap.screenings.label
import com.drstanfield.healthroadmap.screenings.offered
import com.drstanfield.healthroadmap.screenings.value

/** What a screening's page can do, and what it is doing now. */
class ScreeningControls(val state: Screenings, val words: QuestionWords, val send: (ScreeningsEvent) -> Unit) {
    val ready: Boolean get() = state is Screenings.Idle

    /** The test that is open. It stays drawn under the question that asks before it goes. */
    val test: Screenings.Testing? get() = (state as? Screenings.Removing)?.run { Screenings.Testing(test, entry) } ?: state as? Screenings.Testing
}

/** The iPhone's screening sheet, as a page. `sheet` says where each question stands. */
@Composable
fun ScreeningPage(page: Page.Screening, sheet: ScreeningPage, health: Health, tints: RowTints, controls: ScreeningControls, open: (Page) -> Unit) {
    val words = controls.words.screeningWords
    val dates = LocalDates.current
    val line = page.content.line
    val group = page.content.group
    val ready = controls.ready && page.seen != null
    val asked = @Composable { keys: List<String> ->
        for (key in keys) group.fields.find { it.key == key }?.let { QuestionRow(it, page, sheet, health, tints, controls, open) }
    }
    // Null where this screening keeps no tests of its own, or its form does not ask for one.
    val test: ((SheetTest?) -> Unit)? = sheet.tests?.let { choices ->
        { editing -> page.seen?.let { controls.send(ScreeningsEvent.TestOpened(OpenTest(line.id, sheet.methodQuestion, choices, health.screen.myData.months.past.reversed(), editing, it))) } }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp), Arrangement.spacedBy(16.dp)) {
        line.due?.let { Quiet(it, Modifier.padding(horizontal = 16.dp)) }
        page.content.suggestions.forEach { SuggestionCard(it) }
        sheet.latest?.let { latest ->
            Card {
                CardLabel(words.latest)
                latest.line?.let { Text(it, Modifier.padding(16.dp, 13.dp), style = MaterialTheme.typography.bodyLarge) }
                for (field in sheet.shown.mapNotNull { key -> group.fields.find { it.key == key } }) field.answer(dates)?.let { Beside(field.label, it) }
                asked(sheet.followup)
                test?.let { TextButton({ it(latest) }, Modifier.padding(horizontal = 4.dp), ready, contentPadding = PaddingValues(12.dp)) { Text(words.edit, style = MaterialTheme.typography.bodyLarge) } }
            }
        }
        test?.let { MainButton(words.addTest, ready) { it(null) } }
        if (sheet.past.isNotEmpty()) {
            Card {
                CardLabel(words.past)
                for (past in sheet.past) {
                    if (test == null) Text(past.line.orEmpty(), Modifier.padding(16.dp, 13.dp), style = MaterialTheme.typography.bodyLarge)
                    else OpensPage(past.line.orEmpty(), ready = ready) { test(past) }
                }
            }
        }
        if (group.notes.isNotEmpty() || sheet.asked.isNotEmpty()) {
            Card {
                group.notes.forEach { Quiet(it, Modifier.padding(16.dp, 8.dp)) }
                asked(sheet.asked)
            }
        }
        sheet.guide?.let { guide ->
            Card { OpensPage(guide.words) { open(Page.Guide(guide, health.screen.plan.screeningViews.orEmpty().find { it.screening == line.id })) } }
        }
    }
}

@Composable
private fun Card(content: @Composable () -> Unit) = Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) { Column(Modifier.padding(vertical = 8.dp)) { content() } }

@Composable
private fun SuggestionCard(suggestion: Suggestion) = Card {
    Column(Modifier.padding(16.dp, 8.dp), Arrangement.spacedBy(12.dp)) {
        Text(suggestion.title, style = MaterialTheme.typography.titleMedium)
        SuggestionDetails(suggestion)
        suggestion.authority?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
private fun QuestionRow(field: FormField, page: Page.Screening, sheet: ScreeningPage, health: Health, tints: RowTints, controls: ScreeningControls, open: (Page) -> Unit) {
    val data = health.screen.myData
    val ready = controls.ready && page.seen != null
    val answer = field.answer(LocalDates.current)
    val sends = { event: (Seen) -> ScreeningsEvent -> page.seen?.let { controls.send(event(it)) } }
    val opens = @Composable { offered: List<String>, hint: String? ->
        val tap = Modifier.clickable(ready, role = Role.Button) { sends { ScreeningsEvent.FieldOpened(OpenField(page.content.line.id, field, offered, sheet.seen, it)) } }
        Beside(field.label, answer ?: controls.words.screeningWords.add, tap, under = hint, opens = R.drawable.chevron_down)
    }
    when (field) {
        // An open menu goes with the test it asks about. An answer that is recorded but no longer offered shows, and cannot be picked.
        is FormField.Choice -> key(sheet.seen) {
            val offered = field.options.filter { it.disabled != true }.associate { it.value to it.label }
            MenuRow(field.label, answer ?: offered[""], offered, field.value, ready) { chosen ->
                sends { ScreeningsEvent.Picked(Pick(EngineEdit.Screening(field.key, chosen, sheet.seen), it)) }
            }
        }
        is FormField.Month -> opens(data.months.offered(field), null)
        is FormField.Number -> opens(emptyList(), field.hint)
        is FormField.Measurement -> page.content.measure?.let { row ->
            ValueRow(Reading.of(row), tintOf(tints, row)) { open(Page.Measure(row)) }
            data.testDates?.get(row.metric)?.let { Quiet(it, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) }
        }
        is FormField.Unknown -> Unit
    }
}

/** Null for a question with no answer. */
private fun FormField.answer(dates: Dates): String? = value.ifEmpty { null }?.let { saved ->
    when (this) {
        is FormField.Choice -> options.find { it.value == saved }?.label ?: saved
        is FormField.Month -> dates.screening(saved)
        else -> saved
    }
}
