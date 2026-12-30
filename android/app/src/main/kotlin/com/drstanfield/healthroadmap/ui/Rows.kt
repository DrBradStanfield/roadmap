package com.drstanfield.healthroadmap.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.TopicLabel
import com.drstanfield.healthroadmap.health.Content
import java.math.BigDecimal

@Composable
fun Title() = Text(
    stringResource(R.string.my_health),
    Modifier.padding(start = 4.dp, top = 12.dp).semantics { heading() },
    style = MaterialTheme.typography.headlineLarge,
)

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

/** One pill a topic, each scrolling the list to its heading. */
@Composable
fun Shortcuts(topics: List<TopicLabel>, jump: (TopicLabel) -> Unit) {
    val accent = MaterialTheme.colorScheme.primary
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
        topics.forEach { topic ->
            Box(Modifier.clip(CircleShape).clickable(role = Role.Button) { jump(topic) }.heightIn(min = 48.dp), Alignment.Center) {
                Text(
                    topic.shortcut,
                    Modifier
                        .background(accent.copy(alpha = 0.11f), CircleShape)
                        .border(1.dp, accent.copy(alpha = 0.18f), CircleShape)
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                    color = accent,
                )
            }
        }
    }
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

@Composable
fun MedicineRow(row: RecordMedicineRow) = Beside(row.label, row.summary)

@Composable
fun OtherSupplementRow(entry: SupplementEntry) = Beside(entry.name, entry.dosed(), under = LocalDates.current.day(entry.startedDay))

fun SupplementEntry.dosed(): String? = dose?.let { listOfNotNull(BigDecimal.valueOf(it).stripTrailingZeros().toPlainString(), unit).joinToString(" ") }

/** A name with its answer beside it, or under it in large text. TalkBack reads both as one. */
@Composable
fun Beside(name: String, answer: String?, under: String? = null) {
    val row = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 13.dp)
    val words = @Composable { modifier: Modifier ->
        Column(modifier) {
            Text(name, style = MaterialTheme.typography.bodyLarge)
            under?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
    if (largeText()) {
        Column(row, Arrangement.spacedBy(2.dp)) {
            words(Modifier)
            answer?.let { Quiet(it) }
        }
    } else {
        Row(row, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            words(Modifier.weight(1f))
            answer?.let { Quiet(it, Modifier.weight(1f), TextAlign.End) }
        }
    }
}

@Composable
fun ScreeningRow(screening: Content.Screening, readings: List<Reading>, measures: @Composable () -> Unit) {
    val dates = LocalDates.current
    val answers = screening.group.fields.mapNotNull { it.answered(dates) }
    val past = screening.tests.filter { it.current != true }
    if (screening.suggestions.isEmpty() && past.isEmpty() && screening.group.notes.isEmpty() && answers.isEmpty() && readings.isEmpty()) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(16.dp), Arrangement.spacedBy(6.dp)) {
            Text(screening.title, style = MaterialTheme.typography.titleMedium)
            screening.tests.forEach { Quiet(it.line()) }
            screening.due?.let { Quiet(it) }
        }
        return
    }
    Opening(
        screening.title,
        closed = readings.joinToString("\n") { it.short }.ifEmpty { null },
        marked = screening.suggestions.any { !it.references.isNullOrEmpty() },
        under = {
            val current = screening.tests.find { it.current == true }
            current?.let { Quiet(it.line()) }
            screening.due?.let { Quiet(it) }
            screening.suggestions.forEach { Quiet(listOfNotNull(it.title, it.authority).joinToString(" · ")) }
        },
    ) {
        screening.suggestions.forEach { SuggestionDetails(it) }
        past.forEach { Text(it.line(), style = MaterialTheme.typography.bodyMedium) }
        screening.group.notes.forEach { Quiet(it) }
        Answers(answers)
        measures()
    }
}
