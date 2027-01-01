package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.ShelfBlock
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.StackedRow
import com.drstanfield.healthroadmap.health.InlineRun
import com.drstanfield.healthroadmap.health.inlineRuns
import com.drstanfield.healthroadmap.health.shown
import com.drstanfield.healthroadmap.health.stackedRows

/** An uploaded document's words. Its original file is named, and cannot be opened here yet. */
@Composable
fun DocumentPage(document: ShelfDocument, words: QuestionWords.Document) = Reader {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(document.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold))
        Quiet(document.dated(words))
        document.sourceFileName?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
    DocumentBody(remember(document) { document.shown })
}

@Composable
internal fun DocumentBody(blocks: List<ShelfBlock>) {
    if (blocks.isNotEmpty()) SelectionContainer { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { blocks.forEach { Block(it) } } }
}

/** The day never breaks over two lines. */
@Composable
fun ShelfDocument.dated(words: QuestionWords.Document): String = day?.let { LocalDates.current.day(it).replace(' ', ' ') } ?: words.noDate

@Composable
private fun Block(block: ShelfBlock) = when (block) {
    is ShelfBlock.Heading -> Text(
        styled(block.text),
        Modifier.semantics { heading() },
        style = MaterialTheme.typography.run { if (block.level <= 1) titleLarge else if (block.level == 2L) titleMedium else bodyMedium }.copy(fontWeight = FontWeight.Bold),
    )
    is ShelfBlock.Paragraph -> Text(styled(block.text), style = MaterialTheme.typography.bodyLarge)
    is ShelfBlock.Bullets -> Marked(block.items.map { "•" to it })
    is ShelfBlock.Numbered -> Marked(block.items.map { it.marker to it.text })
    is ShelfBlock.Table -> Table(block.rows)
    is ShelfBlock.Unknown -> Unit
}

@Composable
private fun Marked(items: List<Pair<String, String>>) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    for ((marker, words) in items) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(marker, style = MaterialTheme.typography.bodyLarge)
        Text(styled(words), style = MaterialTheme.typography.bodyLarge)
    }
}

/** In columns when every cell fits on one line, else one row at a time. */
@Composable
private fun Table(rows: List<List<String>>) = BoxWithConstraints {
    val plain = MaterialTheme.typography.bodyMedium
    fun style(row: Int): TextStyle = if (row == 0) plain.copy(fontWeight = FontWeight.SemiBold) else plain
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val density = LocalDensity.current
    val widths = remember(rows, plain, density) {
        List(rows.maxOf { it.size }) { column ->
            with(density) { rows.withIndex().maxOf { (index, row) -> row.getOrNull(column)?.let { measurer.measure(styled(it), style(index)).size.width } ?: 0 }.toDp() + 1.dp }
        }
    }
    if (widths.fold(GAP * (widths.size - 1)) { sum, width -> sum + width } <= maxWidth) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            rows.forEachIndexed { index, row ->
                Row(horizontalArrangement = Arrangement.spacedBy(GAP)) { row.forEachIndexed { column, cell -> Text(styled(cell), Modifier.width(widths[column]), style = style(index)) } }
                if (index == 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    } else {
        // A table of one row has no row under its header to stack.
        val stacked = if (rows.size == 1) rows.map { StackedRow(it.first(), it.drop(1).joinToString(" · ")) } else stackedRows(rows)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (row in stacked) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(styled(row.name), style = style(0))
                if (row.rest.isNotEmpty()) Text(styled(row.rest), style = plain, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

private val GAP = 16.dp

private fun styled(text: String): AnnotatedString = buildAnnotatedString {
    for (run in inlineRuns(text)) appendRun(run)
}

internal fun AnnotatedString.Builder.appendRun(run: InlineRun) {
    val style = SpanStyle(
        fontWeight = FontWeight.Bold.takeIf { run.bold },
        fontStyle = FontStyle.Italic.takeIf { run.italic },
        fontFamily = FontFamily.Monospace.takeIf { run.code },
        textDecoration = TextDecoration.LineThrough.takeIf { run.strike },
    )
    withStyle(style) { append(run.text) }
}
