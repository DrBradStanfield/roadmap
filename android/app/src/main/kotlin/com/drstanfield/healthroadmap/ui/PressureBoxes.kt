package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.BpAdvance
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.values.Place
import com.drstanfield.healthroadmap.values.ValueEvent
import com.drstanfield.healthroadmap.values.ValueSheet
import kotlinx.coroutines.delay

/** A blood pressure's two numbers. A top number that is whole moves the person on to the bottom one, when the engine says so. */
@Composable
fun PressureBoxes(sheet: ValueSheet, words: QuestionWords, send: (EntryEvent) -> Unit) {
    val w = words.entryWords
    val old = sheet.shown.correcting
    val top = remember { FocusRequester() }
    val bottom = remember { FocusRequester() }
    LaunchedEffect(Unit) { (if (sheet.at == Place.BOTTOM) bottom else top).requestFocus() }
    // A key, a tap in a box or a new day is a new revision, and ends the pause.
    val advance = (sheet.turn.entry as? Entry.Judged)?.answer?.advance
    LaunchedEffect(sheet.turn.revision, advance) {
        if (advance == BpAdvance.DEFER) delay(words.advancePauseMs)
        if (advance == BpAdvance.DEFER || advance == BpAdvance.ADVANCE) bottom.requestFocus()
    }
    val half = @Composable { modifier: Modifier, label: String, text: String, hint: String?, focus: FocusRequester, isBottom: Boolean ->
        Column(modifier, Arrangement.spacedBy(4.dp)) {
            // The box says its own name to TalkBack.
            Text(label, Modifier.clearAndSetSemantics {}, MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
            NumberBox(
                text, label, null, hint ?: w.placeholder, KeyboardType.Number,
                Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { if (it.isFocused) send(ValueEvent.Focused(isBottom)) },
            ) { send(ValueEvent.TextChanged(it, isBottom)) }
        }
    }
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val unit = @Composable { Text(sheet.shown.unit, color = quiet, style = MaterialTheme.typography.bodyLarge) }
    if (largeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            half(Modifier, w.systolic, sheet.text, old?.systolic, top, false)
            half(Modifier, w.diastolic, sheet.bottom, old?.diastolic, bottom, true)
            unit()
        }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            half(Modifier.weight(1f), w.systolic, sheet.text, old?.systolic, top, false)
            Text("/", Modifier.align(Alignment.Bottom), quiet, style = MaterialTheme.typography.headlineLarge)
            half(Modifier.weight(1f), w.diastolic, sheet.bottom, old?.diastolic, bottom, true)
            unit()
        }
    }
}
