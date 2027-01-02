package com.drstanfield.healthroadmap.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.HealthLayoutNotice
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.TopicLabel
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.plain

@Composable
fun Title(aboutYou: () -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth().padding(start = 4.dp, top = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(8.dp),
        maxItemsInEachRow = if (largeText()) 1 else 2,
    ) {
        Text(
            stringResource(R.string.my_health),
            Modifier.align(Alignment.CenterVertically).padding(end = 14.dp).semantics { heading() },
            style = MaterialTheme.typography.headlineLarge,
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(aboutYou) { Icon(painterResource(R.drawable.about_you), pageWords().settings, tint = MaterialTheme.colorScheme.primary) }
            SyncButton()
        }
    }
}

@Composable
fun DueLine(text: String, open: () -> Unit) {
    Row(
        Modifier.clip(CircleShape).clickable(onClick = open).heightIn(min = 48.dp).padding(horizontal = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyMedium)
        Symbol(R.drawable.chevron_right, MaterialTheme.colorScheme.onSurfaceVariant, 18.dp)
    }
}

@Composable
fun Shortcuts(topics: List<TopicLabel>, jump: (TopicLabel) -> Unit) {
    val room = Modifier.fillMaxWidth().padding(vertical = 6.dp)
    if (largeText()) {
        Column(room, Arrangement.spacedBy(8.dp)) { topics.forEach { Pill(it.shortcut, Modifier.fillMaxWidth()) { jump(it) } } }
    } else {
        Row(room, Arrangement.spacedBy(8.dp)) { topics.forEach { Pill(it.shortcut, Modifier.weight(1f)) { jump(it) } } }
    }
}

@Composable
private fun Pill(words: String, modifier: Modifier, open: () -> Unit) {
    val accent = MaterialTheme.colorScheme.primary
    Box(modifier.clip(CircleShape).clickable(role = Role.Button, onClick = open).heightIn(min = 48.dp), Alignment.Center) {
        Text(
            words,
            Modifier
                .fillMaxWidth()
                .background(accent.copy(alpha = 0.11f), CircleShape)
                .border(1.dp, accent.copy(alpha = 0.18f), CircleShape)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
            color = accent,
        )
    }
}

@Composable
fun NoticeCard(notice: HealthLayoutNotice, act: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(10.dp)) {
        Text(notice.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        Quiet(notice.text)
        notice.action?.let { TextButton(act, contentPadding = PaddingValues(0.dp)) { Text(it, style = MaterialTheme.typography.bodyLarge) } }
    }
}

/** Adds something. With no `act` this app cannot yet: it is drawn grey, and TalkBack says it is off. */
@Composable
fun AddRow(words: String, ready: Boolean = true, act: (() -> Unit)?) {
    val colour = if (act == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.primary
    Row(
        Modifier.fillMaxWidth().clickable(ready && act != null, role = Role.Button) { act?.invoke() }.heightIn(min = 52.dp).padding(16.dp, 12.dp),
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        Symbol(R.drawable.add_circle, colour, 24.dp)
        Text(words, style = MaterialTheme.typography.bodyLarge, color = colour)
    }
}

@Composable
fun CardLabel(text: String) = Text(
    text,
    Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp).semantics { heading() },
    style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)

/** What a card is about, and how much it matters: under it when both do not fit on a line. */
@Composable
fun Badge(category: String?, words: String, priority: String?) {
    val tone = tone(priority)
    FlowRow(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp).semantics(mergeDescendants = true) { heading() },
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        category?.let { Text(it, Modifier.padding(end = 12.dp), style = MaterialTheme.typography.titleMedium) }
        Text(
            words,
            Modifier.background(tone.copy(alpha = 0.12f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
            color = tone,
        )
    }
}

/** health-core marks bold as `**words**`. */
@Composable
fun Note(text: String) {
    val words = buildAnnotatedString {
        text.split("**").forEachIndexed { index, part -> if (index % 2 == 0) append(part) else withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(part) } }
    }
    Text(words, Modifier.padding(16.dp, 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
fun TopicHeading(topic: TopicLabel) = SectionHeading(topic.title, symbolOf(topic.topic), topic.tint.colour() ?: MaterialTheme.colorScheme.onSurfaceVariant)

/** In the iPhone's own mint and brown. */
@Composable
fun ShelfHeading(scans: Boolean, words: QuestionWords.Document) {
    val dark = LocalDark.current
    if (scans) SectionHeading(words.scans, R.drawable.shelf_scans, Color(if (dark) 0xFF00DAC3 else 0xFF00C8B3))
    else SectionHeading(words.others, R.drawable.shelf_documents, Color(if (dark) 0xFFB78A66 else 0xFFAC7F5E))
}

@Composable
internal fun SectionHeading(title: String, @DrawableRes symbol: Int?, tint: Color) {
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 16.dp, bottom = 6.dp).semantics(mergeDescendants = true) { heading() },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        symbol?.let { Symbol(it, tint, scaled(24)) }
        Text(title, style = MaterialTheme.typography.titleLarge)
    }
}

@DrawableRes
private fun symbolOf(topic: String): Int? = when (topic) {
    "weight" -> R.drawable.topic_weight
    "sleep" -> R.drawable.topic_sleep
    "fitness" -> R.drawable.topic_fitness
    "bloodPressure" -> R.drawable.topic_blood_pressure
    "cholesterol" -> R.drawable.topic_cholesterol
    "screening" -> R.drawable.topic_screening
    "skin" -> R.drawable.topic_skin
    "bloodTests" -> R.drawable.topic_blood_tests
    "supplements" -> R.drawable.topic_supplements
    "other" -> R.drawable.topic_other
    else -> null
}

fun SupplementEntry.dosed(): String? = dose?.let { listOfNotNull(it.plain(), unit).joinToString(" ") }

/** A name with its answer beside it, or under it in large text. TalkBack reads both as one. `opens` marks one that opens a menu, a calendar or a page, and `add` stands in for an answer not given yet. */
@Composable
fun Beside(name: String, answer: String?, modifier: Modifier = Modifier, under: String? = null, @DrawableRes opens: Int? = null, add: String? = null) {
    val said = answer ?: add
    val color = if (answer == null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
    val row = modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 13.dp)
    val words = @Composable { room: Modifier ->
        Column(room) {
            Text(name, style = MaterialTheme.typography.bodyLarge)
            under?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
    val more = @Composable { opens?.let { Symbol(it, MaterialTheme.colorScheme.onSurfaceVariant, scaled(18)) } }
    if (largeText()) {
        Column(row, Arrangement.spacedBy(2.dp)) {
            words(Modifier)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                said?.let { Quiet(it, Modifier.weight(1f, fill = false), color = color) }
                more()
            }
        }
    } else {
        Row(row, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            words(Modifier.weight(1f))
            said?.let { Quiet(it, Modifier.widthIn(max = 220.dp), TextAlign.End, color) }
            more()
        }
    }
}

@Composable
fun ScreeningRow(screening: Content.Screening, open: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(screening.line.page != null, onClick = open).semantics(mergeDescendants = true) {}.heightIn(min = 52.dp).padding(16.dp),
    Arrangement.spacedBy(12.dp),
    Alignment.CenterVertically,
) {
    val line = screening.line
    Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
        Text(line.title, style = MaterialTheme.typography.bodyLarge)
        listOfNotNull(line.summary, line.due, line.line).forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
    line.add?.let { Text(it, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.primary) }
    Symbol(R.drawable.chevron_right, MaterialTheme.colorScheme.onSurfaceVariant, 20.dp)
}
