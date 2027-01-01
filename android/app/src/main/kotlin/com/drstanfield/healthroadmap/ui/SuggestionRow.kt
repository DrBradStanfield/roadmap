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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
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
internal fun SuggestionRow(suggestion: Suggestion, question: QuestionCard?, ask: (QuestionCard) -> Unit, dismiss: ((AlcoholWords) -> Unit)?, card: CardOpening) {
    if (suggestion.plain == true && !suggestion.hasEvidence) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(16.dp), Arrangement.spacedBy(6.dp)) {
            Text(suggestion.title, style = MaterialTheme.typography.titleMedium)
            Quiet(suggestion.description)
        }
    } else {
        // Asked for while the row is shut, so the drawing is there when it opens.
        val loop = suggestion.loop()
        Opening(suggestion.title, opened = card, marked = SharedWords.SOURCES.takeUnless { suggestion.references.isNullOrEmpty() }) {
            SuggestionDetails(suggestion, loop)
            question?.let { OpensPage(it.label, MaterialTheme.typography.titleSmall, inset = 0.dp, hint = pageWords().guideHint) { ask(it) } }
            suggestion.alcoholQuestion?.let { words ->
                words.opensWith?.let { label -> OutlinedButton({ dismiss?.invoke(words) }, enabled = dismiss != null) { Text(label, style = MaterialTheme.typography.bodyMedium) } }
            }
        }
    }
}

/**
 * A row that opens in place. `closed` shows only while it is shut; `marked` says it cites sources; `start` leaves room before the title.
 */
@Composable
internal fun Opening(
    title: String,
    marked: String? = null,
    header: Modifier = Modifier,
    closed: String? = null,
    inset: Dp = 16.dp,
    start: Dp = inset,
    opened: CardOpening = CardOpening(rememberCards(), "sources"),
    body: Modifier = Modifier,
    details: @Composable () -> Unit,
) {
    val open = opened.value
    SelectionFeedback(open)
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    Column {
        Column(
            header
                .fillMaxWidth()
                .clickable { opened.value = !opened.value }
                .semantics {
                    if (open) collapse { opened.value = false; true } else expand { opened.value = true; true }
                }
                .heightIn(min = 52.dp)
                .padding(start = start, top = 16.dp, end = inset, bottom = 16.dp),
            Arrangement.spacedBy(6.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                if (marked != null && !largeText()) SourcesMark(marked)
                Symbol(R.drawable.chevron_down, MaterialTheme.colorScheme.onSurfaceVariant, 20.dp, Modifier.rotate(turn))
            }
            if (!open) closed?.let { Quiet(it) }
            if (marked != null && largeText()) SourcesMark(marked)
        }
        AnimatedVisibility(open) {
            Column(body.padding(start = inset, end = inset, bottom = 16.dp), Arrangement.spacedBy(12.dp)) { details() }
        }
    }
}

@Composable
private fun SourcesMark(words: String) = Text(words, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun Quiet(text: String, modifier: Modifier = Modifier, side: TextAlign? = null, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) =
    Text(text, modifier, textAlign = side, style = MaterialTheme.typography.bodyMedium, color = color)
