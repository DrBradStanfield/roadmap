package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.RowTints
import kotlinx.coroutines.launch

@Composable
fun HealthList(health: Health, tints: RowTints, open: (Page) -> Unit) {
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    fun goTo(key: String) {
        val line = health.lineOf(key)
        if (line >= 0) scope.launch { list.animateScrollToItem(line) }
    }
    LazyColumn(
        Modifier.fillMaxSize().testTag(HEALTH_LIST),
        state = list,
        contentPadding = WindowInsets.navigationBars.asPaddingValues(),
    ) {
        items(health.lines, key = { it.key }, contentType = { it.content::class }) { line ->
            BandRow(line.part, line.topic?.band.colour() ?: MaterialTheme.colorScheme.background) { ContentRow(line.content, tints, ::goTo, open) }
        }
    }
}

const val HEALTH_LIST = "health.list"

@Composable
private fun ContentRow(content: Content, tints: RowTints, goTo: (String) -> Unit, open: (Page) -> Unit) = when (content) {
    Content.Title -> Title()
    is Content.Due -> DueLine(content.text) { goTo(Content.screeningKey(content.screening)) }
    is Content.Shortcuts -> Shortcuts(content.topics) { goTo(Content.headingKey(it.topic)) }
    is Content.Heading -> TopicHeading(content.topic)
    is Content.Value -> ValueRow(content.row.reading(content.under), tintOf(tints, content.row)) { open(Page.Measure(content.row)) }
    is Content.Derived -> ValueRow(
        Reading(content.tile.label, content.opens.latest?.day?.let { LocalDates.current.month(it) }, content.tile.value, content.tile.unit, previous = null, trend = emptyList()),
        tintOf(tints, content.opens),
    ) { open(Page.Measure(content.opens)) }
    is Content.Card -> SuggestionRow(content.suggestion, content.question) { open(Page.Question(it)) }
    is Content.Question -> OpensPage(content.card.label) { open(Page.Question(content.card)) }
    is Content.Screening -> ScreeningRow(content, content.measures.map { it.reading(it.target) }) {
        content.measures.forEach { row -> ValueRow(row.reading(row.target), tintOf(tints, row), inset = 0.dp) { open(Page.Measure(row)) } }
    }
    is Content.Medicine -> MedicineRow(content.row)
    is Content.Supplement -> SupplementRow(content)
    is Content.OtherSupplement -> OtherSupplementRow(content.entry)
    is Content.GroupTitle -> Text(content.text, Modifier.padding(16.dp, 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
    is Content.Note -> Text(content.text, Modifier.padding(16.dp, 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    is Content.Foot -> Spacer(Modifier.height(14.dp))
}

@Composable
private fun SupplementRow(content: Content.Supplement) = Opening(
    content.row.title,
    marked = !content.row.card?.references.isNullOrEmpty(),
    ticked = content.row.ticked,
    closed = content.row.line,
    under = { content.taken?.dosed()?.let { Quiet(it) } },
) { content.row.card?.let { SuggestionDetails(it) } }

@Composable
private fun MyDataRow.reading(under: String?): Reading {
    val day = latest?.day?.let { LocalDates.current.month(it) }
    return Reading(label, listOfNotNull(under, day).joinToString(" · ").ifEmpty { null }, latest?.value, unit.takeIf { latest != null }.orEmpty(), previous, trend.orEmpty())
}

@Composable
fun tintOf(tints: RowTints, row: MyDataRow) = colourOf(tints.of(row)) ?: MaterialTheme.colorScheme.primary
