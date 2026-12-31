package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.TrendRange

/** The engine's recent values, oldest first. One value is no trend, so it draws nothing. */
@Composable
fun Trend(points: List<Double>, tint: Color, modifier: Modifier) {
    if (points.size < 2) return
    val range = TrendRange.of(points)
    Canvas(modifier) {
        val pad = 3.dp.toPx()
        val spots = points.mapIndexed { index, value ->
            Offset(
                x = pad + index * (size.width - 2 * pad) / (points.size - 1),
                y = size.height - pad - range.place(value) * (size.height - 2 * pad),
            )
        }
        val line = Path().apply {
            moveTo(spots.first().x, spots.first().y)
            spots.drop(1).forEach { lineTo(it.x, it.y) }
        }
        val under = Path().apply {
            addPath(line)
            lineTo(spots.last().x, size.height)
            lineTo(spots.first().x, size.height)
            close()
        }
        drawPath(under, Brush.verticalGradient(listOf(tint.copy(alpha = 0.125f), tint.copy(alpha = 0f))))
        drawPath(line, tint, style = Stroke(1.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(tint, 2.5.dp.toPx(), spots.last())
    }
}
