package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.health.counts
import com.drstanfield.healthroadmap.health.struck

/** A row the record keeps as a mistake is struck through. A value that does not count is quiet. `correct` is null where a tap does nothing. */
@Composable
fun HistoryRow(row: MetricHistoryRow, history: MetricHistory, correct: (() -> Unit)?) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val counts = history.counts(row)
    val small = MaterialTheme.typography.labelSmall
    val line = (if (correct == null) Modifier else Modifier.clickable(onClick = correct))
        .fillMaxWidth()
        .semantics(mergeDescendants = true) {}
        .padding(horizontal = 16.dp, vertical = 13.dp)
    val day = @Composable { room: Modifier ->
        Column(room) {
            Text(LocalDates.current.day(row.day), style = MaterialTheme.typography.bodyLarge)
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
