package com.drstanfield.healthroadmap.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal fun bead(time: Float, index: Int): Float {
    val phase = (time + index * .25f) % 1f
    return if (index % 2 == 0) phase else 1 - phase
}

internal fun flight(time: Float, index: Int) = ((time - .3f - index * .15f) / .25f).coerceIn(0f, 1f)

@Composable
internal fun Explanation(
    height: Dp, period: Int, resting: Float,
    loop: @Composable () -> State<Float> = {
        rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(period, easing = LinearEasing)))
    },
    draw: DrawScope.(Float) -> Unit,
) {
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val progress = if (still() || bounds.isEmpty || !LocalWindowInfo.current.isWindowFocused) null else loop()
    Canvas(Modifier.testTag("explanation").fillMaxWidth().height(height).onGloballyPositioned { bounds = it.boundsInWindow() }) {
        draw(progress?.value ?: resting)
    }
}

@Composable
internal fun UploadExplanation(report: String, record: String, chips: List<String>) {
    val ink = MaterialTheme.colorScheme.onSurfaceVariant
    val accent = MaterialTheme.colorScheme.primary
    val paper = MaterialTheme.colorScheme.surface
    val measurer = rememberTextMeasurer()
    val style = MaterialTheme.typography.labelSmall.copy(color = ink, fontSize = (11f / LocalDensity.current.fontScale.coerceAtLeast(1f)).sp)
    val labels = (listOf(report, record) + chips).map { measurer.measure(it, style, maxLines = 1) }
    Explanation(130.dp, 6000, .62f) { time ->
        val width = minOf(size.width * .26f, 84.dp.toPx())
        val left = size.width * .2f
        val right = size.width - left
        val radius = CornerRadius(9.dp.toPx())
        fun card(x: Float, y: Float) {
            val corner = Offset(x - width / 2, y)
            val page = Size(width, 90.dp.toPx())
            drawRoundRect(paper, corner, page, radius)
            drawRoundRect(ink.copy(.4f), corner, page, radius, style = Stroke(1.dp.toPx()))
        }
        card(left - width * .2f, 10.dp.toPx())
        card(left, 22.dp.toPx())
        card(right, 22.dp.toPx())
        fun label(index: Int, x: Float, y: Float) {
            val text = labels[index]
            drawText(text, topLeft = Offset(x - text.size.width / 2f, y - text.size.height / 2f))
        }
        label(0, left, 95.dp.toPx())
        label(1, right, 95.dp.toPx())
        for (i in chips.indices) {
            val y = (40 + 16 * i).dp.toPx()
            val t = flight(time, i)
            drawLine(ink.copy(.5f), Offset(left - width * .32f, y), Offset(left + width * .32f, y), 4.dp.toPx())
            val dot = Offset(right + (i - 1) * 16.dp.toPx(), 64.dp.toPx())
            drawCircle(ink.copy(.5f), 5.dp.toPx(), dot, style = Stroke(1.dp.toPx()))
            if (t == 1f) drawCircle(accent, 5.dp.toPx(), dot)
        }
        for (i in chips.indices) {
            val t = flight(time, i)
            if (t <= 0 || t >= 1) continue
            val eased = t * t * (3 - 2 * t)
            val x = left + (right - left) * eased
            val y = (64 - 100 * eased * (1 - eased)).dp.toPx()
            val chip = labels[i + 2].size
            val half = Offset(chip.width / 2f + 8.dp.toPx(), chip.height / 2f + 4.dp.toPx())
            drawRoundRect(paper, Offset(x, y) - half, Size(half.x * 2, half.y * 2), radius)
            label(i + 2, x, y)
        }
        if (time < .3f) {
            val y = (27 + time * 260).dp.toPx()
            drawLine(accent.copy(.55f), Offset(left - width / 2, y), Offset(left + width / 2, y), 8.dp.toPx())
        }
    }
}
