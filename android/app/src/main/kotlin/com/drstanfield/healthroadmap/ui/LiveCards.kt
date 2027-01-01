package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.healthconnect.*
import com.drstanfield.healthroadmap.healthconnect.LiveState.*
import kotlinx.coroutines.flow.first
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.ceil

internal val LocalLive = staticCompositionLocalOf<LiveControls?> { null }

internal class LiveControls(
    private val table: LiveTable, private val model: LiveModel, private val settings: String,
    private val connect: (Grants) -> Unit, private val manage: (Availability.Missing?) -> Unit,
) {
    private val measures = table.display.measures.filter { it.key in table.rules.fitness }
    private val sleep = table.display.measures.single { it.metric == Metric.sleep }
    private fun word(key: String) = table.display.words.getValue(key)

    suspend fun refresh() {
        model.refresh()
        model.state.first { it !is Checking && it !is Reading }
    }

    @Composable
    fun Settings() {
        val state by model.state.collectAsState()
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            when (val current = state) {
                Away -> return@Column
                is Unavailable -> {
                    Text(word("unavailable"))
                    if (current.reason != Availability.Missing.Unsupported) {
                        Button({ manage(current.reason) }) { Text(word(current.reason.name.lowercase())) }
                    }
                    return@Column
                }
                NotConnected -> {
                    Text(word("permission"))
                    Button({ connect(Metric.entries.toSet()) }) { Text(word("connect")) }
                }
                Denied -> Text(word("denied"))
                is Failed -> Text(word("failure"))
                is NothingFound, is Showing -> Text(pageWords().healthConnected)
                else -> Text(word("reading"))
            }
            Manage()
        }
    }

    @Composable
    private fun Manage() {
        TextButton({ manage(null) }) { Text(settings) }
    }

    @Composable
    fun Card(open: (Page) -> Unit) {
        val state by model.state.collectAsState()
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(10.dp)) {
            Access(state, measures) { measure, readings ->
                FitnessRow(metric(measure), readings[measure.metric]) { open(Page.Fitness(measure.key)) }
            }
            Quiet(word("disclosure"))
        }
    }

    @Composable
    private fun SleepConnect() {
        Text(word("sleep"))
        Text(word("permission"))
        Button({ connect(setOf(Metric.sleep)) }) { Text(word("connect")) }
        Quiet(word("disclosure"))
    }

    @Composable
    fun SleepCard(open: (Page) -> Unit) {
        val state by model.state.collectAsState()
        if (state is Unavailable || state is Checking || state == Away) return
        Column(Modifier.padding(16.dp), Arrangement.spacedBy(10.dp)) {
            when (val current = state) {
                NotConnected -> SleepConnect()
                is Showing, is NothingFound -> {
                    if (Metric.sleep !in (current as LiveState.Granted).grants) {
                        SleepConnect()
                        Manage()
                    } else if (current is Showing) {
                        SleepContent(table, sleep, current.readings.sleep) { open(Page.Fitness(sleep.key)) }
                    } else Quiet(word("empty"))
                }
                Denied -> Quiet(word("denied"))
                else -> Quiet(word("sleep"))
            }
        }
    }

    @Composable
    private fun metric(measure: Measure) = Fitness(table, measure, LocalConfiguration.current.locales[0], ZoneId.systemDefault())

    @Composable
    private fun Access(state: LiveState, wanted: List<Measure>, draw: @Composable (Measure, Readings) -> Unit) {
        when (state) {
            Away -> Unit
            NotConnected -> {
                Text(word("fitness"))
                Text(word("sleep"))
                Text(word("permission"))
                Button({ connect(Metric.entries.toSet()) }) { Text(word("connect")) }
            }
            is Unavailable -> when (state.reason) {
                Availability.Missing.Unsupported -> Text(word("unavailable"))
                else -> Button({ manage(state.reason) }) { Text(word(state.reason.name.lowercase())) }
            }
            is Checking, is Requesting, is Answered, is Reading -> Text(word("reading"))
            is Failed -> Button(model::refresh) { Text(word("failure")) }
            Denied -> {
                Text(word("denied"))
                Manage()
            }
            is NothingFound, is Showing -> {
                val grants = (state as LiveState.Granted).grants
                val allowed = wanted.filter { it.metric in grants }
                val shown = allowed.filter { state is Showing && (it == sleep || state.readings[it.metric].isNotEmpty()) }
                when {
                    allowed.isEmpty() -> Text(word("denied"))
                    shown.isEmpty() -> Text(word("empty"))
                    state is Showing -> shown.forEach { draw(it, state.readings) }
                }
                Manage()
            }
        }
    }

    @Composable
    fun PageFor(key: String, back: () -> Unit) {
        val measure = table.display.measures.first { it.key == key }
        val state by model.state.collectAsState()
        val opening = table.rules.fitness[key]?.opening ?: table.rules.hourly
        val view = model.view(key, opening)
        fun send(event: FitnessEvent) = model.change(key, opening, event)
        Column(Modifier.fillMaxSize().navigationBarsPadding()) {
            PageBar(measure.title, back)
            Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(12.dp)) {
                Access(state, listOf(measure)) { item, readings ->
                    DisposableEffect(key) { onDispose { send(FitnessEvent.ClearSelection) } }
                    Ranges(table, view.range) { send(FitnessEvent.Pick(it)) }
                    if (item == sleep) SleepPage(table, sleep, readings.sleep, view, ::send)
                    else Plot(metric(item), readings[item.metric], view, ::send)
                }
                Quiet(word("history"))
                Quiet(word("disclosure"))
            }
        }
    }
}

@Composable
private fun FitnessRow(metric: Fitness, rows: List<LivePoint>, open: () -> Unit) {
    val measure = metric.measure
    val days = remember(rows, metric.zone) { metric.buckets(rows, false) }
    val latest = days.last()
    val day = LocalDates.current.day(latest.at.atZone(metric.zone).toLocalDate().toString())
    val text = metric.number(latest.value)
    val trend = metric.table.display.trend(days, LocalDate.now(metric.zone), metric.zone)
    Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).clearAndSetSemantics {
        contentDescription = "${measure.title}, $text ${measure.spokenUnit}, $day"
    }.padding(vertical = 8.dp)) {
        Text(measure.title, style = MaterialTheme.typography.titleMedium)
        Text("$text ${measure.unit}", style = MaterialTheme.typography.titleLarge)
        Quiet(day)
        Trend(trend.map { it.value }, checkNotNull(colourOf(measure.tint)), Modifier.size(96.dp, 32.dp))
    }
}

@Composable
private fun Plot(metric: Fitness, rows: List<LivePoint>, view: FitnessView, send: (FitnessEvent) -> Unit) {
    val today = LocalDate.now(metric.zone)
    val chart = remember(rows, view.range, today, metric.zone, metric.locale) { FitnessChart(metric, rows, view.range, today) }
    val window = chart.window(view)
    val points = chart.data.lines.single()
    val dates = LocalDates.current
    fun label(place: Long) = chart.label(place, dates::day)
    val first = ceil(window.start - 0.5).toLong()
    val measure = metric.measure
    val kind = metric.summary(view.range)
    val marked = window.marked?.let { day -> points.find { it.day == day } }
    val value = marked?.value ?: chart.headline(window, kind)
    val words = metric.table.display.words
    if (value == null) Text(words.getValue("emptyRange").replace("{metric}", measure.title))
    else {
        Quiet(marked?.let { label(it.day) } ?: words.getValue(kind))
        Text("${metric.number(value)} ${measure.unit}", style = MaterialTheme.typography.titleLarge)
    }
    Quiet("${label(first)} – ${label(first + window.length.toLong() - 1)}")
    val read = points[window.reading]
    val said = if (value == null) words.getValue("emptyRange").replace("{metric}", measure.title)
    else "${label(read.day)}, ${metric.number(read.value)} ${measure.spokenUnit}"
    val tint = checkNotNull(colourOf(measure.tint))
    BoxWithConstraints {
        val axis = valueAxis(chart.data)
        Chart(window, axis, (constraints.maxWidth - axis.room).coerceAtLeast(1), listOf(tint), tint, measure.title, said) {
            send(FitnessEvent.Move(window, it))
        }
    }
}

@Composable
private fun Ranges(table: LiveTable, range: String, pick: (String) -> Unit) {
    val select = rangePick(range, pick)
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        table.display.ranges.forEachIndexed { index, span ->
            SegmentedButton(span.range == range, { select(span.range) },
                SegmentedButtonDefaults.itemShape(index, table.display.ranges.size), Modifier.heightIn(min = 48.dp), icon = {}) {
                Text(span.range, Modifier.semantics { contentDescription = span.spoken })
            }
        }
    }
}
