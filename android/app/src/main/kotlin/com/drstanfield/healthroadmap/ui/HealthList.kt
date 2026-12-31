package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Column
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Line
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.Reading
import com.drstanfield.healthroadmap.health.RowTints
import kotlinx.coroutines.launch

@Composable
fun HealthList(health: Health, tints: RowTints, open: (Page) -> Unit, dismiss: ((AlcoholWords) -> Unit)?) {
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    fun goTo(line: Int) {
        if (line >= 0) scope.launch { list.animateScrollToItem(line) }
    }
    LazyColumn(
        Modifier.fillMaxSize().testTag(HEALTH_LIST),
        state = list,
        contentPadding = WindowInsets.navigationBars.asPaddingValues(),
    ) {
        items(health.lines, key = { it.key }, contentType = { it.content::class }) { line ->
            BandRow(line.part, line.topic?.band.colour() ?: MaterialTheme.colorScheme.background) {
                Column(Modifier.testTag(line.key)) {
                    Over(line)
                    ContentRow(line.content, tints, { goTo(health.screening(it)) }, { goTo(health.heading(it)) }, open, dismiss)
                }
            }
        }
    }
}

const val HEALTH_LIST = "health.list"

/** What stands at the top of a card, or of a part of one. */
@Composable
private fun Over(line: Line) {
    line.label?.let { CardLabel(it) }
    line.badge?.let { Badge(it, (line.content as? Content.Card)?.suggestion?.priority) }
}

@Composable
private fun ContentRow(content: Content, tints: RowTints, toScreening: (String) -> Unit, toTopic: (String) -> Unit, open: (Page) -> Unit, dismiss: ((AlcoholWords) -> Unit)?) = when (content) {
    Content.Title -> Title { open(Page.AboutYou) }
    is Content.Due -> DueLine(content.due.text) { toScreening(content.due.id) }
    is Content.Shortcuts -> Shortcuts(content.topics) { toTopic(it.topic) }
    is Content.Notice -> NoticeCard(content.notice) { open(Page.AboutYou) }
    is Content.Heading -> TopicHeading(content.topic)
    is Content.Value -> ValueRow(content.reading, tintOf(tints, content.opens)) { open(Page.Measure(content.opens)) }
    is Content.Card -> SuggestionRow(content.suggestion, content.question, { open(Page.Question(it)) }, dismiss)
    is Content.Question -> OpensPage(content.card.label) { open(Page.Question(content.card)) }
    is Content.Screening -> ScreeningRow(content) { row -> ValueRow(Reading.of(row), tintOf(tints, row), inset = 0.dp) { open(Page.Measure(row)) } }
    is Content.Medicine -> Beside(content.row.label, content.row.summary ?: content.add)
    is Content.Supplement -> SupplementRow(content)
    is Content.OtherSupplement -> Beside(content.entry.name, content.entry.dosed() ?: content.addDose, under = content.day)
    is Content.Stopped -> StoppedRow(content.entry, content.line)
    is Content.Action -> Later(content.line.label, Modifier.padding(horizontal = 16.dp), adds = true)
    is Content.Note -> Note(content.text)
    Content.Foot -> Spacer(Modifier.height(14.dp))
}

@Composable
private fun SupplementRow(content: Content.Supplement) = Opening(
    content.row.title,
    marked = !content.row.card?.references.isNullOrEmpty(),
    ticked = content.row.ticked,
    closed = content.row.line,
    under = { content.day?.let { Quiet(listOfNotNull(it, content.taken?.dosed() ?: content.addDose).joinToString(" · ")) } },
) { content.row.card?.let { SuggestionDetails(it) } }

@Composable
fun tintOf(tints: RowTints, row: MyDataRow) = colourOf(tints.of(row)) ?: MaterialTheme.colorScheme.primary
