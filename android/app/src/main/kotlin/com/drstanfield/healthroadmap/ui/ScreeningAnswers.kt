package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.ScreeningHistoryEntry

/** The questions the person has answered, each over its answer. */
@Composable
fun Answers(fields: List<FormField>, dates: Dates) {
    fields.mapNotNull { it.answered(dates) }.forEach { (question, answer) ->
        Column(Modifier.semantics(mergeDescendants = true) {}) {
            Text(question, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(answer, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

private fun FormField.answered(dates: Dates): Pair<String, String>? = when (this) {
    is FormField.Choice -> options.find { it.value == value }?.takeIf { value.isNotEmpty() }?.let { label to it.label }
    is FormField.Month -> value.takeIf { it.isNotEmpty() }?.let { label to dates.month("$it-01") }
    is FormField.Number -> value.takeIf { it.isNotEmpty() }?.let { label to it }
    is FormField.Measurement, is FormField.Unknown -> null
}

/** One screening test in the engine's words: how, when, and what it found. */
fun ScreeningHistoryEntry.line(): String = listOfNotNull(methodLabel, dateLabel, resultLabel).filter { it.isNotEmpty() }.joinToString(" · ")
