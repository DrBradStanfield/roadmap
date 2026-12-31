package com.drstanfield.healthroadmap.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.hasEvidence
import com.drstanfield.healthroadmap.onboarding.opensWith

/** A suggestion: its title, and all its text and sources once opened, with Dismiss where the engine has a question to ask. With no `dismiss` it is off. A plain tip shows its line and opens nothing. */
@Composable
fun SuggestionRow(suggestion: Suggestion, question: QuestionCard?, ask: (QuestionCard) -> Unit, dismiss: ((AlcoholWords) -> Unit)?) {
    if (suggestion.plain == true && !suggestion.hasEvidence) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(16.dp), Arrangement.spacedBy(6.dp)) {
            Text(suggestion.title, style = MaterialTheme.typography.titleMedium)
            Quiet(suggestion.description)
        }
    } else {
        Opening(suggestion.title, marked = !suggestion.references.isNullOrEmpty()) {
            SuggestionDetails(suggestion)
            question?.let { OpensPage(it.label, MaterialTheme.typography.titleSmall, inset = 0.dp) { ask(it) } }
            suggestion.alcoholQuestion?.let { words ->
                words.opensWith?.let { label -> OutlinedButton({ dismiss?.invoke(words) }, enabled = dismiss != null) { Text(label, style = MaterialTheme.typography.bodyMedium) } }
            }
        }
    }
}

/**
 * A row that opens in place. `closed` shows only while it is shut and `under` always; `marked` says it cites sources;
 * `ticked` that the person takes it; `aside` stands beside the title.
 */
@Composable
fun Opening(
    title: String,
    style: TextStyle = MaterialTheme.typography.titleMedium,
    aside: String? = null,
    marked: Boolean = false,
    ticked: Boolean = false,
    closed: String? = null,
    inset: Dp = 16.dp,
    under: @Composable () -> Unit = {},
    details: @Composable () -> Unit,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    Column {
        Column(
            Modifier
                .fillMaxWidth()
                .clickable { open = !open }
                .semantics {
                    if (ticked) selected = true
                    if (open) collapse { open = false; true } else expand { open = true; true }
                }
                .heightIn(min = 52.dp)
                .padding(horizontal = inset, vertical = 16.dp),
            Arrangement.spacedBy(6.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (ticked) Symbol(R.drawable.check_circle, MaterialTheme.colorScheme.primary, 22.dp)
                Text(title, Modifier.weight(1f), style = style)
                aside?.let { Quiet(it) }
                if (marked && !largeText()) SourcesMark()
                Symbol(R.drawable.chevron_down, MaterialTheme.colorScheme.onSurfaceVariant, 20.dp, Modifier.rotate(turn))
            }
            if (!open) closed?.let { Quiet(it) }
            under()
            if (marked && largeText()) SourcesMark()
        }
        AnimatedVisibility(open) {
            Column(Modifier.padding(start = inset, end = inset, bottom = 16.dp), Arrangement.spacedBy(12.dp)) { details() }
        }
    }
}

@Composable
private fun SourcesMark() = Text(SharedWords.SOURCES, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun Quiet(text: String, modifier: Modifier = Modifier, side: TextAlign? = null) =
    Text(text, modifier, textAlign = side, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
