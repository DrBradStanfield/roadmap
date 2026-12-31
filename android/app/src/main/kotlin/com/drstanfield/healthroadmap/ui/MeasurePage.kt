package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.StatTile
import com.drstanfield.healthroadmap.health.MeasureRead
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.Part
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.health.counts
import com.drstanfield.healthroadmap.health.id
import com.drstanfield.healthroadmap.health.latest
import com.drstanfield.healthroadmap.health.struck
import com.drstanfield.healthroadmap.health.words
import com.drstanfield.healthroadmap.values.Shown
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.values.ValuesEvent
import com.drstanfield.healthroadmap.values.takesOneNumber
import com.drstanfield.healthroadmap.values.unitMenu
import java.time.LocalDate

/** What a page does to its test's values, and what it is doing now. */
class ValueControls(val state: Values, val words: QuestionWords, val send: (ValuesEvent) -> Unit) {
    val ready: Boolean get() = state is Values.Idle

    fun open(read: MeasureRead, correcting: MetricHistoryRow? = null) = send(ValuesEvent.Opened(Shown(read.row, correcting, read.seen), LocalDate.now()))
}

@Composable
fun AddValue(read: MeasureRead?, values: ValueControls) = IconButton({ read?.let { values.open(it) } }, enabled = values.ready && read?.row?.takesOneNumber == true) {
    Icon(painterResource(R.drawable.add), ValueWords.ADD_DATA)
}

@Composable
fun MeasurePage(row: MyDataRow, read: MeasureRead, tints: RowTints, values: ValueControls, open: (Page) -> Unit) {
    val rows = read.history.rows
    val ready = values.ready && read.row.takesOneNumber
    LazyColumn(Modifier.fillMaxSize().testTag(HISTORY_LIST), contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
        read.due?.let { item("due") { BandRow(Part.WHOLE) { Quiet(it, Modifier.padding(16.dp)) } } }
        if (rows.isEmpty()) {
            item("none") { BandRow(Part.WHOLE) { NoValues(ready) { values.open(read) } } }
        } else {
            item("chart") { BandRow(Part.TOP) { ChartCard(read, listOfNotNull(tintOf(tints, row), colourOf(tints.diastolic))) } }
            item("unit") {
                BandRow(Part.BOTTOM) {
                    UnitRow(read.history.unit, unitMenu(read.row, read.seen, values.words.lpaUnits), values.ready) { values.send(ValuesEvent.UnitTapped(Shown(read.row, null, read.seen), it)) }
                }
            }
        }
        items(read.tiles, { "tile.${it.key}" }) { BandRow(Part.WHOLE) { TileCard(it) } }
        items(read.guides, { "guide.${it.id}" }) { BandRow(Part.WHOLE) { OpensPage(it.words) { open(Page.Guide(it)) } } }
        itemsIndexed(rows, { _, value -> "value.${value.id}" }, { _, _ -> "value" }) { index, value ->
            BandRow(Part.of(index, rows.size)) { HistoryRow(value, read.history, { values.open(read, value) }.takeIf { ready && !value.struck }) }
        }
        if (rows.isNotEmpty() && read.row.takesOneNumber) item("how") { BandRow(Part.BARE) { Note(ValueWords.HOW_TO_CORRECT) } }
    }
    (values.state as? Values.Idle)?.takeIf { it.row == row.id }?.words?.let { NotSaved(it) { values.send(ValuesEvent.WordsRead) } }
}

@Composable
private fun NoValues(ready: Boolean, add: () -> Unit) = Column(Modifier.padding(16.dp), Arrangement.spacedBy(4.dp)) {
    Quiet(ValueWords.NO_DATA)
    TextButton(add, enabled = ready, contentPadding = PaddingValues(0.dp)) {
        Icon(painterResource(R.drawable.add_circle), null, Modifier.padding(end = 8.dp))
        Text(ValueWords.ADD_FIRST, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun NotSaved(words: String, read: () -> Unit) = AlertDialog(
    onDismissRequest = read,
    confirmButton = { TextButton(read) { Text(ValueWords.OK) } },
    title = { Text(ValueWords.NOT_SAVED) },
    text = { Text(words, Modifier.verticalScroll(rememberScrollState())) },
)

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
