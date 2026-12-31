package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.TypedNumber
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.screenings.FieldEvent
import com.drstanfield.healthroadmap.screenings.FieldQuestion
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent
import com.drstanfield.healthroadmap.screenings.inYear
import com.drstanfield.healthroadmap.screenings.label
import com.drstanfield.healthroadmap.screenings.value
import com.drstanfield.healthroadmap.screenings.year

/** What a screening's page asks over itself, and why an answer was not saved. */
@Composable
fun ScreeningOver(controls: ScreeningControls) = when (val state = controls.state) {
    is Screenings.Idle -> state.words?.let { MessageDialog(it, notSaved = true) { controls.send(ScreeningsEvent.Closed) } } ?: Unit
    is Screenings.Asking -> FieldDialog(state.question, controls)
    is Screenings.Removing -> controls.words.run {
        RemoveDialog(screeningWords.removeTitle, null, screeningWords.remove, entryWords.cancel, { controls.send(ScreeningsEvent.Confirmed) }) { controls.send(ScreeningsEvent.Closed) }
    }
    is Screenings.Saving, is Screenings.Testing -> Unit
}

@Composable
private fun FieldDialog(question: FieldQuestion, controls: ScreeningControls) {
    val words = controls.words
    val open = question.open
    val turn = question.turn
    val close = { controls.send(ScreeningsEvent.Closed) }
    val ask = { event: EntryEvent -> controls.send(ScreeningsEvent.Answered(open, event)) }
    AlertDialog(
        onDismissRequest = close,
        confirmButton = { TextButton({ ask(EntryEvent.Continued(turn.revision)) }, enabled = turn.canSave) { Text(words.entryWords.save) } },
        dismissButton = { TextButton(close, enabled = !turn.busy) { Text(words.entryWords.cancel) } },
        title = { Text(open.field.label) },
        text = {
            // A dialog's window has a registry of its own, which Android would keep outside the app.
            CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
                Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
                    if (open.field is FormField.Number) {
                        NumberBox(question.text, open.field.label, null, open.field.value.ifEmpty { words.entryWords.placeholder }, TypedNumber.VALUE, Modifier.fillMaxWidth()) { ask(FieldEvent.TextChanged(it)) }
                    } else {
                        MonthChoice(question.text, open.offered, words, turn.open) { ask(FieldEvent.TextChanged(it)) }
                        if (open.field.value.isNotEmpty()) TextButton({ ask(FieldEvent.Cleared) }, enabled = turn.open) { Text(words.screeningWords.clearDate, style = MaterialTheme.typography.bodyLarge) }
                    }
                    Problem(turn.entry.problem(), otherwise = (open.field as? FormField.Number)?.hint)
                }
            }
        },
    )
}

/** A month from `offered`, by year and month. One stored outside the list shows whole where the month goes. */
@Composable
fun MonthChoice(picked: String, offered: List<String>, words: QuestionWords, ready: Boolean, pick: (String) -> Unit) {
    val w = words.questionWords
    val dates = LocalDates.current
    val years = offered.map { it.year }.distinct()
    val months = offered.filter { it.year == picked.year }
    SideBySide(
        { Picker(w.year, picked.year.ifEmpty { null }, years, years.firstOrNull(), { it }, "", ready, it) { year -> pick(inYear(offered, picked, year)) } },
        { Picker(w.month, picked.takeIf { it in offered }, months, months.firstOrNull(), dates::monthAlone, "", ready && months.isNotEmpty(), it, pick) },
    )
}
