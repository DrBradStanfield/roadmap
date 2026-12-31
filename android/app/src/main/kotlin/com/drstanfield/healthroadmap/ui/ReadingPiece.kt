package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.background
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.LibraryBlock
import com.drstanfield.healthroadmap.bridge.LibraryListLayout
import com.drstanfield.healthroadmap.bridge.LibraryReadingItem
import com.drstanfield.healthroadmap.bridge.LibraryReadingPiece

@Composable
fun ReadingPiece(piece: LibraryReadingPiece) = when (piece) {
    is LibraryReadingPiece.Prose -> piece.runs.forEach { Prose(it) }
    is LibraryReadingPiece.Paragraph -> Prose(piece.text)
    is LibraryReadingPiece.View -> ViewBox(piece.label, piece.paragraphs)
    is LibraryReadingPiece.Note -> NoteBox(piece.text)
    is LibraryReadingPiece.List -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        piece.lead?.let { Text(it, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        when (piece.layout) {
            LibraryListLayout.ROWS -> LabelledRows(piece.items, columns = piece.labelColumn == true)
            LibraryListLayout.STEPS -> NumberedSteps(piece.items.map { it.words })
            else -> Bullets(piece.items.map { it.words })
        }
    }
}

@Composable
fun BlockPiece(block: LibraryBlock) = when (block) {
    is LibraryBlock.Paragraph -> Prose(block.text)
    is LibraryBlock.Bullets -> Bullets(block.items)
    is LibraryBlock.Steps -> NumberedSteps(block.items)
    is LibraryBlock.View -> ViewBox(block.label, block.paragraphs)
    is LibraryBlock.Note -> NoteBox(block.text)
    is LibraryBlock.Unknown -> Unit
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

@Composable
fun NumberedSteps(items: List<String>, style: TextStyle = MaterialTheme.typography.bodyLarge) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        items.forEachIndexed { index, item ->
            Row(Modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(scaled(28)).background(MaterialTheme.colorScheme.secondaryContainer, CircleShape), Alignment.Center) {
                    Text("${index + 1}", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSecondaryContainer)
                }
                Text(item, Modifier.padding(top = 3.dp), style = style)
            }
        }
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
