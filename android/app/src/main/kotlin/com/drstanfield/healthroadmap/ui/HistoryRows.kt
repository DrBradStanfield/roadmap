package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.health.Removal
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.health.counts
import com.drstanfield.healthroadmap.health.struck
import com.drstanfield.healthroadmap.values.ValuesEvent
import kotlinx.coroutines.launch

/** What swiping a row left, or TalkBack's own action for it, asks for. */
class Remove(val removal: Removal, val ask: () -> Unit)

/** A row the record keeps as a mistake is struck through. A value that does not count is quiet. `correct` is null where a tap does nothing. */
@Composable
fun HistoryRow(row: MetricHistoryRow, history: MetricHistory, correct: (() -> Unit)?, remove: Remove? = null) {
    val date = LocalDates.current.day(row.day)
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val counts = history.counts(row)
    val small = MaterialTheme.typography.labelSmall
    val line = (if (correct == null) Modifier else Modifier.clickable(onClick = correct))
        .fillMaxWidth()
        .semantics(mergeDescendants = true) {
            remove?.let { customActions = listOf(CustomAccessibilityAction("${it.removal.words.action}, $date") { it.ask(); true }) }
        }
        .padding(horizontal = 16.dp, vertical = 13.dp)
    val day = @Composable { room: Modifier ->
        Column(room) {
            Text(date, style = MaterialTheme.typography.bodyLarge)
            when {
                row.struck -> Text(ValueWords.MISTAKE, style = small, color = quiet)
                !counts -> Text(ValueWords.NOT_USED, style = small, color = tone("attention"))
                row.current -> Text(ValueWords.IN_USE, style = small, color = MaterialTheme.colorScheme.primary)
                row.correction -> Text(ValueWords.CORRECTED, style = small, color = quiet)
            }
        }
    }
    val value = @Composable { room: Modifier, align: TextAlign ->
        Text(
            "${row.value} ${row.unit ?: history.unit}".trim(),
            room,
            textAlign = align,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (counts) FontWeight.SemiBold else FontWeight.Normal,
            color = if (counts) MaterialTheme.colorScheme.onSurface else quiet,
            textDecoration = if (row.struck) TextDecoration.LineThrough else null,
        )
    }
    Swiped(remove) {
        if (largeText()) {
            Column(line, Arrangement.spacedBy(2.dp)) {
                day(Modifier)
                value(Modifier, TextAlign.Start)
            }
        } else {
            Row(line, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                day(Modifier.weight(1f))
                value(Modifier.weight(1f), TextAlign.End)
            }
        }
    }
}

/** A slow drag past half the row, or any quick one, asks. The row slides back at once: it goes only when the question is answered. */
@Composable
private fun Swiped(remove: Remove?, row: @Composable () -> Unit) {
    if (remove == null) return row()
    val swipe = rememberSwipeToDismissBoxState()
    val scope = rememberCoroutineScope()
    SwipeToDismissBox(
        swipe,
        backgroundContent = {
            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.error).padding(horizontal = 16.dp), Alignment.CenterEnd) {
                Text(remove.removal.words.action, Modifier.clearAndSetSemantics {}, MaterialTheme.colorScheme.onError, style = MaterialTheme.typography.bodyLarge)
            }
        },
        enableDismissFromStartToEnd = false,
        onDismiss = {
            remove.ask()
            scope.launch { swipe.reset() }
        },
    ) { Box(Modifier.background(MaterialTheme.colorScheme.surface)) { row() } }
}

@Composable
fun RemoveDialog(removal: Removal, send: (ValuesEvent) -> Unit) = AlertDialog(
    onDismissRequest = { send(ValuesEvent.Closed) },
    confirmButton = { TextButton({ send(ValuesEvent.Confirmed) }) { Text(removal.words.remove, color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton({ send(ValuesEvent.Closed) }) { Text(removal.words.keep) } },
    title = { Text(removal.words.title) },
    text = { DialogText(removal.value.body) },
)
