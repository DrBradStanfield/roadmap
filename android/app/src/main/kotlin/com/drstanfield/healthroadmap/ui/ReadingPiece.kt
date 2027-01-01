package com.drstanfield.healthroadmap.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.LibraryListLayout
import com.drstanfield.healthroadmap.bridge.LibraryReadingItem
import com.drstanfield.healthroadmap.bridge.LibraryReadingPiece
import com.drstanfield.healthroadmap.figures.PlaybackEvent

@Composable
fun ReadingPiece(piece: LibraryReadingPiece, loop: FigureLoop? = null) = when (piece) {
    is LibraryReadingPiece.Prose -> piece.runs.forEach { Prose(it) }
    is LibraryReadingPiece.Paragraph -> Prose(piece.text)
    is LibraryReadingPiece.View -> ViewBox(piece.label, piece.paragraphs)
    is LibraryReadingPiece.Note -> NoteBox(piece.text)
    is LibraryReadingPiece.List -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        piece.lead?.let { Text(it, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        val words = piece.items.map { it.words }
        when (piece.layout) {
            LibraryListLayout.ROWS -> LabelledRows(piece.items, columns = piece.labelColumn == true)
            LibraryListLayout.STEPS -> NumberedSteps(words, loop = loop.takeIf { piece.tiesFigure == true })
            LibraryListLayout.BULLETS -> Bullets(words)
            else -> if (piece.ordered) NumberedSteps(words) else Bullets(words)
        }
    }
}

private val LibraryReadingItem.words: String get() = whole ?: (label.orEmpty() + text)

@Composable
fun Prose(text: String) = Text(text, style = MaterialTheme.typography.bodyLarge.copy(lineHeight = MaterialTheme.typography.bodyLarge.fontSize * 1.5f))

@Composable
fun Bullets(items: List<String>, style: TextStyle = MaterialTheme.typography.bodyLarge) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.padding(top = scaled(8)).size(6.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                Text(it, style = style)
            }
        }
    }
}

/** With a `loop` the step being drawn is marked, and a tap shows a step in the drawing. */
@Composable
fun NumberedSteps(items: List<String>, style: TextStyle = MaterialTheme.typography.bodyLarge, loop: FigureLoop? = null) {
    val words = LocalFigures.current.words
    val still = still()
    val marked = loop?.now?.markedStep
    Column {
        items.forEachIndexed { index, item ->
            val spoken = "${phoneWord("guides.step").replace("{number}", "${index + 1}")}, $item"
            val press = if (loop == null) Modifier else
                Modifier.clickable(interactionSource = null, indication = null, onClickLabel = words.showStep, role = Role.Button) { loop.send(PlaybackEvent.Tapped(index, still)) }.semantics { selected = marked == index }
            Step(index + 1, item, style, marked == index, last = index == items.lastIndex, press.semantics(mergeDescendants = true) { contentDescription = spoken })
        }
    }
}

@Composable
private fun Step(number: Int, words: String, style: TextStyle, marked: Boolean, last: Boolean, modifier: Modifier) {
    val colours = MaterialTheme.colorScheme
    val badge by animateColorAsState(if (marked) colours.primary else colours.secondaryContainer, tween(300), label = "badge")
    val digit by animateColorAsState(if (marked) colours.onPrimary else colours.onSecondaryContainer, tween(300), label = "digit")
    val side = scaled(28)
    val line = colours.outlineVariant
    val joined = if (last) Modifier else Modifier.drawBehind { drawLine(line, Offset(side.toPx() / 2, (side + 6.dp).toPx()), Offset(side.toPx() / 2, size.height - 6.dp.toPx()), 1.dp.toPx()) }
    Row(modifier.fillMaxWidth().then(joined).padding(bottom = if (last) 0.dp else 22.dp), Arrangement.spacedBy(14.dp)) {
        Box(Modifier.size(side).drawBehind { drawCircle(badge) }, Alignment.Center) { Text("$number", style = MaterialTheme.typography.titleSmall, color = digit) }
        Text(words, Modifier.padding(top = 3.dp), style = style)
    }
}

@Composable
private fun LabelledRows(items: List<LibraryReadingItem>, columns: Boolean) {
    val beside = columns && !largeText()
    Column {
        items.forEachIndexed { index, item ->
            if (index > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            val row = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = item.words }.padding(vertical = 10.dp)
            if (beside) {
                Row(row, Arrangement.spacedBy(14.dp)) {
                    RowLabel(item, Modifier.width(scaled(104)))
                    Text(item.text, style = MaterialTheme.typography.bodyLarge)
                }
            } else {
                Column(row, Arrangement.spacedBy(4.dp)) {
                    RowLabel(item, Modifier)
                    Text(item.text, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}

@Composable
private fun RowLabel(item: LibraryReadingItem, modifier: Modifier) {
    item.label?.let { Text(it, modifier, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold) }
}

@Composable
private fun ViewBox(label: String, paragraphs: List<String>) {
    Column(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.6f), RoundedCornerShape(16.dp)).padding(18.dp),
        Arrangement.spacedBy(10.dp),
    ) {
        Text(label, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
        paragraphs.forEach { Prose(it) }
    }
}

@Composable
private fun NoteBox(text: String) {
    val quiet = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp)).padding(14.dp),
        Arrangement.spacedBy(10.dp),
    ) {
        Symbol(R.drawable.info, quiet, 20.dp)
        Text(text, style = MaterialTheme.typography.bodyMedium, color = quiet)
    }
}
