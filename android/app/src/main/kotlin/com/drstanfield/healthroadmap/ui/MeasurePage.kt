package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.StatTile
import com.drstanfield.healthroadmap.health.ChartView
import com.drstanfield.healthroadmap.health.ChartWindow
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.MeasureRead
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.Part
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.health.available
import com.drstanfield.healthroadmap.health.egfrReading
import com.drstanfield.healthroadmap.health.id
import com.drstanfield.healthroadmap.health.retained
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.health.struck
import com.drstanfield.healthroadmap.health.words
import com.drstanfield.healthroadmap.values.MoveSource
import com.drstanfield.healthroadmap.values.Shown
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.values.ValuesEvent
import com.drstanfield.healthroadmap.values.unitMenu
import java.time.LocalDate

/** What a page does to its test's values, and what it is doing now. */
class ValueControls(val state: Values, val words: QuestionWords, val pick: (BloodTestFound) -> Unit = {}, val send: (ValuesEvent) -> Unit) {
    val ready: Boolean get() = state is Values.Idle || state is Values.Moved

    /** What is drawn over the page. */
    val over: Values? get() = state.takeIf { it is Values.Moving || it is Values.Open || it is Values.Searching }

    fun open(read: MeasureRead, correcting: MetricHistoryRow? = null) = send(ValuesEvent.Opened(Shown(read.row, correcting, read.seen), LocalDate.now()))
}

@Composable
fun AddValue(read: MeasureRead?, values: ValueControls) = IconButton({ read?.let { values.open(it) } }, enabled = values.ready && read != null) {
    Icon(painterResource(R.drawable.add), ValueWords.ADD_DATA)
}

@Composable
fun MeasurePage(page: Page.Measure, health: Health, tints: RowTints, values: ValueControls, open: (Page) -> Unit) {
    val row = page.row
    val data = health.screen.myData
    val words = pageWords()
    val read = page.read.available
    val details = when (val load = page.read) {
        is Load.Reading -> load.details
        is Load.Unread -> load.details
        else -> null
    }
    val kept = page.read.retained
    val held = data.rows.find { it.id == row.id }?.latest != null
    var chart by rememberSaveable(row.id) { mutableStateOf(ChartView()) }
    LazyColumn(Modifier.fillMaxSize().testTag(MEASURE_LIST), contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
        (details?.due ?: read?.due)?.let { item("due") { BandRow(Part.WHOLE) { Quiet(it, Modifier.padding(16.dp)) } } }
        if (kept != null && kept.history.rows.isNotEmpty() && (read != null || held)) {
            item("chart") {
                BandRow(Part.WHOLE) {
                    ChartCard(kept, chart, tints, values.words) { event -> kept.chart?.let { chart = ChartWindow(it, chart).on(event) } }
                }
            }
        }
        if (page.read is Load.Unread || (!held && read?.history?.rows?.isEmpty() == true)) {
            item("none") {
                BandRow(Part.WHOLE) {
                    Column {
                        if (page.read is Load.Unread && held) {
                            Quiet(words.failed.replace("{label}", row.label) + words.held, Modifier.padding(16.dp))
                        } else {
                            val seen = read?.seen ?: details?.seen
                            NoValues(values.ready && seen != null) {
                                seen?.let { values.send(ValuesEvent.Opened(Shown(row, null, it), LocalDate.now())) }
                            }
                        }
                        if (page.read is Load.Unread) TextButton({ open(page) }, Modifier.padding(horizontal = 8.dp)) { Text(phoneWord("common.retry")) }
                    }
                }
            }
        }
        if (read != null && read.history.rows.isNotEmpty()) {
            item("all") { BandRow(Part.TOP) { OpensPage(phoneWord("history.all")) { open(Page.AllData(row, page.read)) } } }
            item("unit") {
                BandRow(Part.BOTTOM) {
                    UnitRow(read.history.unit, unitMenu(read.row, read.seen, values.words.lpaUnits), values.ready) { values.send(ValuesEvent.UnitTapped(Shown(read.row, null, read.seen), it)) }
                }
            }
        }
        health.egfrReading(row.id, words.derived)?.let {
            item("derived") { BandRow(Part.WHOLE) { ValueRow(it, tintOf(tints, row)) } }
        }
        if (row.id == words.parent) {
            data.labTests?.find { it.id == words.results }?.let {
                item("lab") { BandRow(Part.WHOLE) { OpensPage(words.lab) { open(Page.Measure(it)) } } }
            }
        }
        items(details?.tiles ?: read?.tiles.orEmpty(), { "tile.${it.key}" }) { BandRow(Part.WHOLE) { TileCard(it) } }
        items(details?.guides ?: read?.guides.orEmpty(), { "guide.${it.id}" }) { BandRow(Part.WHOLE) { OpensPage(it.words, hint = pageWords().guideHint) { open(Page.Guide(it)) } } }
    }
    NotSaved(row, values)
}

/** Every value the record keeps of a measure. */
@Composable
fun AllDataPage(row: MyDataRow, read: MeasureRead, values: ValueControls, ready: Boolean) {
    val rows = read.history.rows
    val words = pageWords()
    val ids = remember(read) { read.movable?.rowIds.orEmpty().toSet() }
    val hint = if (rows.any { !it.struck && it.id in ids }) words.moveHint else ""
    val list = rememberLazyListState()
    val focus = remember { FocusRequester() }
    val moved = (values.state as? Values.Moved)?.takeIf { it.row == row.id }
    val target = rows.indexOfFirst { !it.struck && it.day == moved?.day }
    val view = LocalView.current
    LaunchedEffect(moved, ready, target) {
        if (moved != null && ready && target >= 0) {
            list.scrollToItem(target)
        }
    }
    val leaving by rememberUpdatedState(moved)
    DisposableEffect(Unit) { onDispose { if (leaving != null) values.send(ValuesEvent.WordsRead) } }
    LazyColumn(Modifier.fillMaxSize().testTag(HISTORY_LIST), state = list, contentPadding = WindowInsets.navigationBars.asPaddingValues()) {
        itemsIndexed(rows, { _, value -> "value.${value.id}" }, { _, _ -> "value" }) { index, value ->
            BandRow(Part.of(index, rows.size)) {
                val remove = read.removals[value.id]?.takeIf { ready }?.let { Remove(it) { values.send(ValuesEvent.RemoveTapped(it)) } }
                val move = read.movable?.takeIf { ready && !value.struck && value.id in ids }?.let {
                    MoveDate(it.title) {
                        values.send(ValuesEvent.MoveTapped(MoveSource(row.id, value.day, it.title, read.seen, words.moveChanged)))
                    }
                }
                val here = ready && index == target
                HistoryRow(value, read.history, { values.open(read, value) }.takeIf { ready && !value.struck }, remove, move,
                    if (here) Modifier.focusRequester(focus) else Modifier)
                if (here) LaunchedEffect(moved) {
                    focus.requestFocus()
                    moved?.let { view.announceForAccessibility(it.words) }
                    values.send(ValuesEvent.WordsRead)
                }
            }
        }
        if (rows.isNotEmpty()) item("how") { BandRow(Part.BARE) { Note(ValueWords.HOW_TO_CORRECT + (if (read.removals.isEmpty()) "" else ValueWords.HOW_TO_REMOVE) + hint) } }
    }
    NotSaved(row, values)
}

@Composable
private fun NotSaved(row: MyDataRow, values: ValueControls) {
    (values.state as? Values.Idle)?.takeIf { it.row == row.id }?.words?.let { MessageDialog(it, notSaved = true) { values.send(ValuesEvent.WordsRead) } }
}

@Composable
private fun NoValues(ready: Boolean, add: () -> Unit) = Column(Modifier.padding(16.dp), Arrangement.spacedBy(4.dp)) {
    Quiet(ValueWords.NO_DATA)
    TextButton(add, enabled = ready, contentPadding = PaddingValues(0.dp)) {
        Icon(painterResource(R.drawable.add_circle), null, Modifier.padding(end = 8.dp))
        Text(ValueWords.ADD_FIRST, style = MaterialTheme.typography.bodyLarge)
    }
}

const val MEASURE_LIST = "measure.list"
const val HISTORY_LIST = "history.list"

@Composable
private fun TileCard(tile: StatTile) {
    Column(Modifier.padding(vertical = 4.dp)) {
        Beside(tile.label, "${tile.value} ${tile.unit}".trim(), under = tile.status?.label)
        Quiet(tile.about, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp))
    }
}
