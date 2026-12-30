package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.StatTile
import com.drstanfield.healthroadmap.health.MeasureRead
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.Part
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.counts
import com.drstanfield.healthroadmap.health.latest
import com.drstanfield.healthroadmap.health.struck
import com.drstanfield.healthroadmap.health.words

/** The chart, what the engine works out from the measure, its guides, then every value. */
@Composable
fun MeasurePage(row: MyDataRow, read: MeasureRead, tints: RowTints, open: (Page) -> Unit) {
    val rows = read.history.rows
    LazyColumn(Modifier.fillMaxSize().testTag(HISTORY_LIST), contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
        read.due?.let { item("due") { BandRow(Part.WHOLE) { Quiet(it, Modifier.padding(16.dp)) } } }
        if (rows.isNotEmpty()) item("chart") { BandRow(Part.WHOLE) { ChartCard(read, listOfNotNull(tintOf(tints, row), colourOf(tints.diastolic))) } }
        items(read.tiles, { "tile.${it.key}" }) { BandRow(Part.WHOLE) { TileCard(it) } }
        items(read.guides, { "guide.${it.id}" }) { BandRow(Part.WHOLE) { OpensPage(it.words) { open(Page.Guide(it)) } } }
        itemsIndexed(rows, { _, value -> "value.${value.id}" }, { _, _ -> "value" }) { index, value ->
            BandRow(Part.of(index, rows.size)) { HistoryRow(value, value.unit ?: read.history.unit, counts = read.history.counts(value)) }
        }
    }
}

const val HISTORY_LIST = "history.list"

@Composable
private fun ChartCard(read: MeasureRead, tints: List<Color>) {
    val history = read.history
    val dates = LocalDates.current
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(10.dp)) {
        history.latest?.let { Latest(it, it.unit ?: history.unit, counts = history.counts(it)) }
        listOfNotNull(history.unitsNote, history.singleReadingLine).forEach { Quiet(it) }
        read.chart?.let { Chart(it, tints) }
        history.markers.orEmpty().forEach { Text("${dates.day(it.day)}: ${it.label}", style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable
private fun Latest(row: MetricHistoryRow, unit: String, counts: Boolean) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.semantics(mergeDescendants = true) {}) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                row.value,
                Modifier.alignByBaseline(),
                style = MaterialTheme.typography.headlineLarge.copy(fontWeight = if (counts) FontWeight.SemiBold else FontWeight.Normal),
                color = if (counts) MaterialTheme.colorScheme.onSurface else quiet,
            )
            Text(unit, Modifier.alignByBaseline(), style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Normal), color = quiet)
        }
        Quiet(LocalDates.current.day(row.day))
    }
}

@Composable
private fun TileCard(tile: StatTile) {
    Column(Modifier.padding(vertical = 4.dp)) {
        Beside(tile.label, "${tile.value} ${tile.unit}".trim(), under = tile.status?.label)
        Quiet(tile.about, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp))
    }
}

/** A row the record keeps as a mistake is struck through. A value that does not count is quiet. */
@Composable
private fun HistoryRow(row: MetricHistoryRow, unit: String, counts: Boolean) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 16.dp, vertical = 13.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(LocalDates.current.day(row.day), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        Text(
            "${row.value} $unit".trim(),
            Modifier.weight(1f),
            textAlign = TextAlign.End,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (counts) FontWeight.SemiBold else FontWeight.Normal,
            color = if (counts) MaterialTheme.colorScheme.onSurface else quiet,
            textDecoration = if (row.struck) TextDecoration.LineThrough else null,
        )
    }
}
