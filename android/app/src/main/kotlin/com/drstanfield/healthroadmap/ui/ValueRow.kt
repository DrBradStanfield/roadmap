package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.Reading
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.ValueWords

private fun Reading.under(dates: Dates): String? = listOfNotNull(target, day?.let(dates::month)).joinToString(" · ").ifEmpty { null }

/** Everything but the trend and the previous value, on one line. */
fun Reading.short(dates: Dates): String = listOfNotNull("$label ${value.orEmpty()} $unit".trim(), under(dates)).joinToString(" · ")

/** The row as one sentence for TalkBack. */
private fun Reading.spoken(dates: Dates, adds: Boolean): String = listOfNotNull(
    label,
    under(dates),
    value?.let { "$it $unit".trim() } ?: ValueWords.ADD_SPOKEN.takeIf { adds },
    previous?.let { "${SharedWords.PREVIOUS} $it" },
).joinToString(", ")

/** With `adds`, a row with no value offers to add one on its page. */
@Composable
fun ValueRow(reading: Reading, tint: Color, inset: Dp = 16.dp, adds: Boolean = false, open: () -> Unit) {
    val spoken = reading.spoken(LocalDates.current, adds)
    val row = Modifier
        .fillMaxWidth()
        .clickable(onClick = open)
        .semantics(mergeDescendants = true) { contentDescription = spoken }
        .heightIn(min = 60.dp)
        .padding(horizontal = inset, vertical = 11.dp)
    if (largeText()) {
        Column(row, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Name(reading, Modifier)
            Amount(reading, adds, Alignment.Start)
        }
    } else {
        Row(row, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Name(reading, Modifier.weight(1f))
            Trend(reading.trend, tint, Modifier.size(width = 56.dp, height = 28.dp))
            Amount(reading, adds, Alignment.End, Modifier.widthIn(min = scaled(108)))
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
private fun Amount(reading: Reading, adds: Boolean, side: Alignment.Horizontal, modifier: Modifier = Modifier) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodySmall
    Column(modifier, horizontalAlignment = side) {
        if (reading.value == null && adds) Text(ValueWords.ADD, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.primary)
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
