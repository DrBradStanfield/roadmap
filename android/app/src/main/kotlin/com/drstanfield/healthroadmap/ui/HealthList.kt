package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Line
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.values.ValuesEvent
import com.drstanfield.healthroadmap.values.isPressure
import kotlinx.coroutines.launch

@Composable
fun HealthList(health: Health, tints: RowTints, values: ValueControls, supplements: SupplementControls, medicines: MedicineControls, open: (Page) -> Unit, dismiss: ((AlcoholWords) -> Unit)?, drawn: (Health) -> Unit = {}) {
    val list = rememberLazyListState()
    Prompts(list, health)
    val cards = rememberCards()
    val keys = remember(health) { health.lines.mapTo(mutableSetOf()) { it.key } }
    val tour = LocalTour.current
    val anchor = tourAnchor(health, list, values.words.tour, tour)
    val scope = rememberCoroutineScope()
    fun goTo(line: Int) {
        if (line >= 0) scope.launch { list.animateScrollToItem(line) }
    }
    val products = remember(list) { ProductPositions(list) }
    ProductFrame(products, cards, health) {
        LazyColumn(
            Modifier.fillMaxSize().imePadding().watchList(list, cards, keys).testTag(HEALTH_LIST).drawWithContent {
                drawContent()
                drawn(health)
            },
            state = list,
            contentPadding = WindowInsets.navigationBars.asPaddingValues(),
        ) {
            itemsIndexed(health.lines, key = { _, line -> line.key }, contentType = { _, line -> line.content::class }) { index, line ->
                BandRow(line.part, line.topic?.band.colour() ?: MaterialTheme.colorScheme.background) {
                    Column(Modifier.testTag(line.key)) {
                        if (index == anchor) TourTip(values.words.tour, tour)
                        Over(line)
                        ContentRow(line.content, CardOpening(cards, line.key, products, index), tints, { goTo(health.screening(it)) }, { goTo(health.heading(it)) }, values, supplements, medicines, open, dismiss)
                    }
                }
            }
        }
    }
}

const val HEALTH_LIST = "health.list"
private const val ADD_BLOOD_TEST = "addBloodTest"
private const val ADD_SUPPLEMENT = "addSupplement"

/** What stands at the top of a card, or of a part of one. */
@Composable
private fun Over(line: Line) {
    line.label?.let { CardLabel(it) }
    line.badge?.let { Badge(line.category, it, (line.content as? Content.Card)?.suggestion?.priority) }
}

@Composable
private fun ContentRow(content: Content, card: CardOpening, tints: RowTints, toScreening: (String) -> Unit, toTopic: (String) -> Unit, values: ValueControls, supplements: SupplementControls, medicines: MedicineControls, open: (Page) -> Unit, dismiss: ((AlcoholWords) -> Unit)?) = when (content) {
    Content.Sleep -> LocalLive.current?.SleepCard(open) ?: Unit
    Content.Fitness -> LocalLive.current?.Card(open) ?: Unit
    Content.Title -> {
        InboxNotice()
        Title { open(Page.AboutYou) }
    }
    is Content.Due -> DueLine(content.due.text) { toScreening(content.due.id) }
    is Content.Shortcuts -> Shortcuts(content.topics) { toTopic(it.topic) }
    is Content.Notice -> NoticeCard(content.notice) { open(Page.AboutYou) }
    is Content.Heading -> {
        TopicHeading(content.topic)
        com.drstanfield.healthroadmap.upload.UploadButton(content.topic.topic)
    }
    is Content.Value -> {
        val open = { open(Page.Measure(content.opens)) }
        val tint = tintOf(tints, content.tinted)
        if (content.opens.isPressure && content.reading.value != null) LargeValue(content.reading, content.reading.value, tint, values.words.chartWords, open) else ValueRow(content.reading, tint, open)
    }
    is Content.Card -> SuggestionRow(content.suggestion, content.question, { open(Page.Question(it)) }, dismiss, card)
    is Content.Question -> OpensPage(content.card.label, hint = pageWords().guideHint) { open(Page.Question(content.card)) }
    is Content.Screening -> ScreeningRow(content) { open(Page.Screening(content)) }
    is Content.Medicine -> {
        val does = medicines.words.medicineWords.run { if (content.row.summary == null) record else change }
        Beside(content.row.label, content.row.summary, Modifier.clickable(onClickLabel = does, role = Role.Button) { medicines.open(content.row.key) }, opens = R.drawable.chevron_right, add = content.add)
    }
    is Content.Supplement -> SupplementRow(content, supplements, card)
    is Content.OtherSupplement -> OwnSupplementRow(content, supplements)
    is Content.Stopped -> StoppedRow(content, supplements)
    is Content.Action -> when (content.line.id) {
        ADD_BLOOD_TEST -> AddRow(content.line.label, values.ready) { values.send(ValuesEvent.SearchOpened) }
        ADD_SUPPLEMENT -> AddRow(content.line.label, supplements.ready, supplements::search)
        else -> AddRow(content.line.label, act = null)
    }
    is Content.Shelf -> ShelfHeading(content.scans, values.words.documentWords)
    is Content.Document -> content.document.run {
        val day = dated(values.words.documentWords)
        OpensPage(title, under = if (content.scan) day else "$typeLabel · $day") { open(Page.Document(this)) }
    }
    is Content.Note -> Note(content.text)
    Content.Foot -> Spacer(Modifier.height(14.dp))
}

@Composable
fun tintOf(tints: RowTints, row: MyDataRow) = colourOf(tints.of(row, LocalDark.current)) ?: MaterialTheme.colorScheme.primary
