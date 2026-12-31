package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.CardFigure
import com.drstanfield.healthroadmap.bridge.CardFigureMark
import com.drstanfield.healthroadmap.bridge.CardFigureShade
import com.drstanfield.healthroadmap.bridge.CardFigureShape
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.figures.fade

/** A card's steps, its drawing and what the drawing's colours mean. Without the drawing the steps stay. */
@Composable
fun CardFigureView(card: CardFigure, loop: FigureLoop?) {
    Column(Modifier.padding(top = 4.dp, bottom = 6.dp)) {
        NumberedSteps(card.steps, MaterialTheme.typography.bodyMedium, loop)
        if (loop != null) {
            FigureStage(loop, Modifier.padding(top = 16.dp, bottom = 10.dp))
            Legend(card) { card.legend.forEach { MarkLabel(it, loop.figure) } }
        }
    }
}

/** On one line when every mark fits, and otherwise one under another. */
@Composable
private fun Legend(card: CardFigure, marks: @Composable () -> Unit) = Layout(marks, Modifier.semantics { contentDescription = card.legendLabel }) { items, room ->
    val placed = items.map { it.measure(room.copy(minWidth = 0, minHeight = 0)) }
    val gaps = placed.size - 1
    val left = room.maxWidth - placed.sumOf { it.width }
    if (left >= gaps * 12.dp.roundToPx()) {
        layout(room.maxWidth, placed.maxOfOrNull { it.height } ?: 0) {
            var x = 0
            placed.forEach {
                it.placeRelative(x, 0)
                x += it.width + left / maxOf(gaps, 1)
            }
        }
    } else {
        val gap = 6.dp.roundToPx()
        layout(room.maxWidth, placed.sumOf { it.height } + gaps * gap) {
            var y = 0
            placed.forEach {
                it.placeRelative(0, y)
                y += it.height + gap
            }
        }
    }
}

@Composable
private fun MarkLabel(mark: CardFigureMark, figure: Figure) {
    val shade = shade()
    fun CardFigureShade.drawn() = figure.colour(colour, shade).fade(opacity ?: 1.0)
    val block = mark.shape == CardFigureShape.BLOCK
    val outline = if (block) RoundedCornerShape(4.dp) else CircleShape
    val edge = mark.edge?.let { Modifier.border(1.5.dp, it.drawn(), outline) } ?: Modifier
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(scaled(if (block) 14 else 11)).height(scaled(11)).background(mark.fill.drawn(), outline).then(edge))
        Text(mark.label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
