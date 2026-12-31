package com.drstanfield.healthroadmap.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.bridge.HealthLayoutNotice
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.TopicLabel
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Reading
import com.drstanfield.healthroadmap.health.SharedWords
import java.math.BigDecimal

@Composable
fun Title(aboutYou: () -> Unit) = Row(Modifier.fillMaxWidth().padding(start = 4.dp, top = 12.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Text(stringResource(R.string.my_health), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.headlineLarge)
    IconButton(aboutYou) { Icon(painterResource(R.drawable.about_you), SharedWords.ABOUT_YOU, tint = MaterialTheme.colorScheme.primary) }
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

/** A control this app cannot act on yet, drawn grey. TalkBack says it is off. */
@Composable
fun Later(words: String, modifier: Modifier = Modifier, adds: Boolean = false) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        modifier.heightIn(min = 48.dp).semantics(mergeDescendants = true) {
            role = Role.Button
            disabled()
        },
        Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically,
    ) {
        if (adds) Symbol(R.drawable.add_circle, quiet, 24.dp)
        Text(words, style = MaterialTheme.typography.bodyLarge, color = quiet)
    }
}

@Composable
fun CardLabel(text: String) = Text(
    text,
    Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp).semantics { heading() },
    style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)

@Composable
fun Badge(words: String, priority: String?) {
    val tone = tone(priority)
    Text(
        words,
        Modifier
            .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 4.dp)
            .background(tone.copy(alpha = 0.12f), CircleShape)
            .padding(horizontal = 8.dp, vertical = 3.dp)
            .semantics { heading() },
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
        color = tone,
    )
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
fun TopicHeading(topic: TopicLabel) {
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 16.dp, bottom = 6.dp).semantics(mergeDescendants = true) { heading() },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        symbolOf(topic.topic)?.let { Symbol(it, topic.tint.colour() ?: MaterialTheme.colorScheme.onSurfaceVariant, scaled(24)) }
        Text(topic.title, style = MaterialTheme.typography.titleLarge)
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

fun SupplementEntry.dosed(): String? = dose?.let { listOfNotNull(BigDecimal.valueOf(it).stripTrailingZeros().toPlainString(), unit).joinToString(" ") }

/** A name with its answer beside it, or under it in large text. TalkBack reads both as one. `opens` marks one that opens a menu or a calendar. */
@Composable
fun Beside(name: String, answer: String?, modifier: Modifier = Modifier, under: String? = null, opens: Boolean = false) {
    val row = modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 13.dp)
    val words = @Composable { room: Modifier ->
        Column(room) {
            Text(name, style = MaterialTheme.typography.bodyLarge)
            under?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
    val more = @Composable { Symbol(R.drawable.chevron_down, MaterialTheme.colorScheme.onSurfaceVariant, scaled(18)) }
    if (largeText()) {
        Column(row, Arrangement.spacedBy(2.dp)) {
            words(Modifier)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                answer?.let { Quiet(it, Modifier.weight(1f, fill = false)) }
                if (opens) more()
            }
        }
    } else {
        Row(row, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            words(Modifier.weight(1f))
            answer?.let { Quiet(it, Modifier.widthIn(max = 220.dp), TextAlign.End) }
            if (opens) more()
        }
    }
}

@Composable
fun StoppedRow(entry: SupplementEntry, line: HealthLayoutLine.Stopped) = Column {
    Beside(entry.name, entry.dosed() ?: line.addDose, under = line.day)
    Later(line.action, Modifier.padding(horizontal = 16.dp))
}

/** Opens in place to the suggestions, earlier tests, answers and saved measure, and stays shut when it holds none. */
@Composable
fun ScreeningRow(screening: Content.Screening, measured: @Composable (MyDataRow) -> Unit) {
    val dates = LocalDates.current
    val line = screening.line
    val answers = screening.group.fields.mapNotNull { it.answered(dates) }
    val past = screening.tests.filter { it.current != true }
    val measure = screening.measure?.takeIf { it.latest != null }
    val lines = listOfNotNull(line.summary, line.due, line.line)
    if (screening.suggestions.isEmpty() && past.isEmpty() && screening.group.notes.isEmpty() && answers.isEmpty() && measure == null) {
        Beside(line.title, line.add, under = lines.joinToString("\n").ifEmpty { null })
        return
    }
    Opening(
        line.title,
        style = MaterialTheme.typography.bodyLarge,
        aside = line.add,
        closed = measure?.let { Reading.of(it).short(dates) },
        marked = screening.suggestions.any { !it.references.isNullOrEmpty() },
        under = { lines.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) } },
    ) {
        screening.suggestions.forEach {
            Text(it.title, style = MaterialTheme.typography.titleSmall)
            SuggestionDetails(it)
            it.authority?.let { authority -> Text(authority, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        past.forEach { Text(it.line(), style = MaterialTheme.typography.bodyMedium) }
        screening.group.notes.forEach { Quiet(it) }
        Answers(answers)
        measure?.let { measured(it) }
    }
}
