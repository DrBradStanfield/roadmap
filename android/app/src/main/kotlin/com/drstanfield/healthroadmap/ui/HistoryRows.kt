package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.health.Removal
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.health.counts
import com.drstanfield.healthroadmap.health.struck

class Remove(val removal: Removal, val ask: () -> Unit)

class MoveDate(val title: String, val open: () -> Unit)

/** A row the record keeps as a mistake is struck through. A value that does not count is quiet. `correct` is null where a tap does nothing. */
@Composable
fun HistoryRow(row: MetricHistoryRow, history: MetricHistory, correct: (() -> Unit)?, remove: Remove? = null, move: MoveDate? = null, modifier: Modifier = Modifier) {
    val date = LocalDates.current.day(row.day)
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val counts = history.counts(row)
    val small = MaterialTheme.typography.labelSmall
    val words = pageWords()
    val line = (if (correct == null) modifier else modifier.clickable(onClickLabel = words.correctionHint, onClick = correct))
        .fillMaxWidth()
        .semantics(mergeDescendants = true) {
            if (remove != null) customActions = buildList {
                if (correct != null) add(CustomAccessibilityAction("${words.correct}, $date") { correct(); true })
                add(CustomAccessibilityAction("${remove.removal.words.action}, $date") { remove.ask(); true })
            }
        }
        .padding(horizontal = 16.dp, vertical = 13.dp)
    val day = @Composable { room: Modifier ->
        Column(room) {
            if (move == null) Text(date, style = MaterialTheme.typography.bodyLarge)
            else Box(
                Modifier.clickable(role = Role.Button, onClick = move.open).heightIn(min = 48.dp)
                    .semantics { contentDescription = "${move.title}, $date" },
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(date, Modifier.weight(1f, fill = false), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
                    Icon(painterResource(R.drawable.calendar), null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
                }
            }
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
    Swiped(remove, correct, words.correct) {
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

@Composable
private fun Swiped(remove: Remove?, correct: (() -> Unit)?, label: String, row: @Composable () -> Unit) {
    if (remove == null) return row()
    val colours = MaterialTheme.colorScheme
    LazyRow(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        item { Box(Modifier.fillParentMaxWidth()) { row() } }
        item {
            Row {
                if (correct != null) SwipeAction(label, colours.primary, colours.onPrimary, correct)
                SwipeAction(remove.removal.words.action, colours.error, colours.onError, remove.ask)
            }
        }
    }
}

@Composable
private fun SwipeAction(label: String, background: Color, foreground: Color, act: () -> Unit) {
    Box(
        Modifier.background(background).clickable(onClick = act).semantics { hideFromAccessibility() }
            .heightIn(min = 56.dp).padding(horizontal = if (largeText()) 8.dp else 16.dp),
        contentAlignment = Alignment.Center,
    ) { Text(label, color = foreground) }
}

/** Asks before anything goes. */
@Composable
fun RemoveDialog(title: String, detail: String?, remove: String, keep: String, confirm: () -> Unit, close: () -> Unit) = AlertDialog(
    onDismissRequest = close,
    confirmButton = { TextButton(confirm) { Text(remove, color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(close) { Text(keep) } },
    title = { Text(title) },
    text = detail?.let { { DialogText(it) } },
)
