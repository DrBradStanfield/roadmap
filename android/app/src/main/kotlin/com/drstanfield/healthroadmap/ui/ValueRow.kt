package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.engine.ResolvedWords
import com.drstanfield.healthroadmap.health.Reading
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.health.whenOf
import java.time.LocalDate

private fun Reading.under(dates: Dates): String? = listOfNotNull(target, day?.let(dates::month)).joinToString(" · ").ifEmpty { null }

/** The row as one sentence for TalkBack. */
private fun Reading.spoken(dates: Dates): String = listOfNotNull(
    label,
    under(dates),
    value?.let { "$it $unit".trim() } ?: ValueWords.ADD_SPOKEN,
    previous?.let { "${SharedWords.PREVIOUS} $it" },
).joinToString(", ")

/** A row with no value offers to add one on its page. */
@Composable
fun ValueRow(reading: Reading, tint: Color, open: (() -> Unit)? = null) {
    val spoken = reading.spoken(LocalDates.current)
    val row = Modifier
        .fillMaxWidth()
        .then(if (open == null) Modifier else Modifier.clickable(onClick = open))
        .semantics(mergeDescendants = true) { contentDescription = spoken }
        .heightIn(min = 60.dp)
        .padding(horizontal = 16.dp, vertical = 11.dp)
    if (largeText()) {
        Column(row, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Name(reading, Modifier)
            Amount(reading, Alignment.Start)
        }
    } else {
        Row(row, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Name(reading, Modifier.weight(1f))
            Trend(reading.trend, tint, Modifier.size(width = 56.dp, height = 28.dp))
            Amount(reading, Alignment.End, Modifier.widthIn(min = scaled(108)))
        }
    }
}

/** The iPhone's large card, for a blood pressure with a value. */
@Composable
fun LargeValue(reading: Reading, value: String, tint: Color, words: ResolvedWords, open: () -> Unit) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodyMedium
    val dates = LocalDates.current
    val day = reading.day?.let { words.whenOf(it, LocalDate.now()) ?: dates.day(it) }
    val spoken = listOfNotNull(reading.label, day, value, reading.previous?.let { words.phoneWord("history.previous").replace("{value}", it) }, reading.unit).joinToString(", ")
    val large = largeText()
    Column(
        Modifier.fillMaxWidth().clickable(onClick = open).semantics(mergeDescendants = true) { contentDescription = spoken }.padding(16.dp),
        Arrangement.spacedBy(10.dp),
    ) {
        FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
            Text(reading.label, style = MaterialTheme.typography.titleSmall)
            Row(Modifier.then(if (large) Modifier.fillMaxWidth() else Modifier), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
                day?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = quiet) }
                Symbol(R.drawable.chevron_right, quiet, 18.dp)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Bottom) {
            FlowRow(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                Text(value, Modifier.alignByBaseline(), style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.SemiBold))
                Text(reading.unit, Modifier.alignByBaseline(), quiet, style = small.copy(fontWeight = FontWeight.Medium))
                reading.previous?.let { Text("($it)", Modifier.alignByBaseline(), quiet, style = small) }
            }
            if (!large) Trend(reading.trend, tint, Modifier.size(width = 110.dp, height = 40.dp))
        }
    }
}

@Composable
private fun Name(reading: Reading, modifier: Modifier) {
    Column(modifier) {
        Text(reading.label, style = MaterialTheme.typography.bodyLarge)
        reading.under(LocalDates.current)?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
private fun Amount(reading: Reading, side: Alignment.Horizontal, modifier: Modifier = Modifier) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodySmall
    Column(modifier, horizontalAlignment = side) {
        if (reading.value == null) Text(phoneWord("common.add"), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.primary)
        reading.value?.let { value ->
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(value) }
                    reading.previous?.let { withStyle(small.toSpanStyle().copy(color = quiet)) { append(" ($it)") } }
                },
                style = MaterialTheme.typography.bodyLarge,
            )
            if (reading.unit.isNotEmpty()) Text(reading.unit, style = MaterialTheme.typography.labelSmall, color = quiet)
        }
    }
}

/** From here words and numbers stack, as at the iPhone's accessibility sizes. */
@Composable
fun largeText(): Boolean = LocalDensity.current.fontScale >= 1.5f

/** A width in dp that grows with the text. */
@Composable
fun scaled(width: Int) = (width * LocalDensity.current.fontScale).dp
