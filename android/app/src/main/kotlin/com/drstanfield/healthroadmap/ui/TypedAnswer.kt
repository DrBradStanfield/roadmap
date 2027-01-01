package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.TypedNumber
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.onboarding.Box
import com.drstanfield.healthroadmap.onboarding.Question
import com.drstanfield.healthroadmap.onboarding.QuestionEvent

/** A height or weight, with the units it is typed in. They never change the record's. */
@Composable
fun TypedAnswer(question: Question, words: QuestionWords, send: (EntryEvent) -> Unit) {
    val w = words.questionWords
    val names = if (question.step == OnboardingPlanPage.HEIGHT) listOf(w.cm, w.ftIn) else listOf(w.kg, w.lb)
    val label = phoneWord("common.units")
    val units = @Composable { modifier: Modifier ->
        SingleChoiceSegmentedButtonRow(modifier.semantics { contentDescription = label }) {
            names.forEachIndexed { index, name ->
                SegmentedButton(
                    question.typed.box.us == (index == 1),
                    { send(QuestionEvent.UnitsTapped(question.step, index == 1)) },
                    SegmentedButtonDefaults.itemShape(index, names.size),
                    Modifier.heightIn(min = 48.dp),
                    enabled = !question.busy,
                    icon = {},
                ) { Text(name, style = MaterialTheme.typography.bodyMedium) }
            }
        }
    }
    if (largeText()) {
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
            TypedBoxes(question, words, Modifier.fillMaxWidth(), send)
            units(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            TypedBoxes(question, words, Modifier.weight(1f), send)
            units(Modifier.width(128.dp))
        }
    }
}

@Composable
fun TypedBoxes(question: Question, words: QuestionWords, modifier: Modifier, send: (EntryEvent) -> Unit) {
    val w = words.questionWords
    val box = question.typed.box
    val zero = words.entryWords.placeholder
    val change = { next: Box -> send(QuestionEvent.BoxChanged(question.step, next)) }
    val first = remember { FocusRequester() }
    LaunchedEffect(box.us) { first.requestFocus() }
    if (question.step == OnboardingPlanPage.HEIGHT && box.us) {
        Row(modifier, Arrangement.spacedBy(8.dp)) {
            NumberBox(box.feet, w.feet, w.ft, zero, TypedNumber.FEET, Modifier.weight(1f).focusRequester(first)) { change(box.copy(feet = it)) }
            NumberBox(box.inches, w.inches, w.inch, zero, TypedNumber.INCHES, Modifier.weight(1f)) { change(box.copy(inches = it)) }
        }
    } else {
        val label = if (question.step == OnboardingPlanPage.HEIGHT) w.centimetres else if (box.us) w.pounds else w.kilograms
        NumberBox(box.text, label, null, zero, TypedNumber.VALUE, modifier.focusRequester(first)) { change(box.copy(text = it)) }
    }
}

@Composable
fun NumberBox(text: String, label: String, unit: String?, zero: String, kind: TypedNumber, modifier: Modifier, type: (String) -> Unit) {
    val large = MaterialTheme.typography.headlineMedium.copy(textAlign = TextAlign.Center)
    var typed by remember { mutableStateOf(atEnd(text)) }
    // Never off while a save runs, or the keyboard would go. What is typed then is not taken, and the box shows its own text again.
    OutlinedTextField(
        if (typed.text == text) typed else atEnd(text),
        {
            if (kind.revert(text, it.text) == null) {
                typed = it
                if (it.text != text) type(it.text)
            }
        },
        modifier.semantics { contentDescription = label },
        singleLine = true,
        textStyle = large,
        placeholder = { Text(zero, Modifier.fillMaxWidth(), style = large) },
        suffix = unit?.let { { Text(it, style = MaterialTheme.typography.bodyMedium) } },
        keyboardOptions = KeyboardOptions(keyboardType = if (kind.decimals > 0) KeyboardType.Decimal else KeyboardType.Number),
        shape = RoundedCornerShape(14.dp),
    )
}

private fun atEnd(text: String) = TextFieldValue(text, TextRange(text.length))
