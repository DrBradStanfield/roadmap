package com.drstanfield.healthroadmap.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.figures.FigurePainter
import com.drstanfield.healthroadmap.figures.FigurePlayback
import com.drstanfield.healthroadmap.figures.PlaybackEvent
import com.drstanfield.healthroadmap.figures.on
import com.drstanfield.healthroadmap.figures.start
import com.drstanfield.healthroadmap.health.QuestionWords
import kotlinx.coroutines.delay

/** The library's drawings, each read once. `read` gives null for one the engine does not hold or this app cannot read. */
class Figures(val words: QuestionWords.Figure, private val read: suspend (LibraryFigureKey) -> Figure?) {
    private val held = mutableMapOf<LibraryFigureKey, Figure>()

    fun held(key: LibraryFigureKey): Figure? = held[key]
    suspend fun load(key: LibraryFigureKey): Figure? = held[key] ?: read(key)?.also { held[key] = it }
}

val LocalFigures = compositionLocalOf<Figures> { error("No figures") }

@Composable
fun figureOf(key: LibraryFigureKey): Figure? {
    val figures = LocalFigures.current
    return produceState(figures.held(key), key) { value = figures.load(key) }.value
}

/** One drawing's loop, which its steps move too. */
class FigureLoop(val figure: Figure, private val state: MutableState<FigurePlayback>) {
    val now: FigurePlayback get() = state.value

    fun send(event: PlaybackEvent) {
        state.value = now.on(event, figure.scene.segmentEnds.size)
    }
}

private val playbackSaver = Saver<FigurePlayback, String>(
    save = {
        when (it) {
            is FigurePlayback.Paused -> "paused"
            is FigurePlayback.Showing -> it.step.toString()
            else -> null
        }
    },
    restore = { if (it == "paused") FigurePlayback.Paused(1) else FigurePlayback.Showing(it.toInt(), 1) },
)

/** A step shown and a pause stay when the row scrolls away. */
@Composable
fun loopOf(figure: Figure?): FigureLoop? {
    val state = rememberSaveable(stateSaver = playbackSaver) { mutableStateOf<FigurePlayback>(FigurePlayback.Ready) }
    return figure?.let { remember(it) { FigureLoop(it, state) } }
}

/** Whether the phone is set to remove animations. */
@Composable
fun still(): Boolean = rememberCoroutineScope().coroutineContext[MotionDurationScale]?.scaleFactor == 0f

/** The drawing on its ground. It loops while its middle is on screen; a tap stops it or starts it afresh. */
@Composable
fun FigureStage(loop: FigureLoop, modifier: Modifier = Modifier) {
    val figure = loop.figure
    val now = loop.now
    val still = still()
    val ends = figure.scene.segmentEnds
    val window = LocalWindowInfo.current.containerSize.height
    var visible by remember { mutableStateOf(false) }
    // A new state starts its own clock, so no frame of it is drawn at the last one's place.
    val clock by rememberUpdatedState(remember(now) { mutableFloatStateOf(now.start(ends).toFloat()) })
    LaunchedEffect(visible, still, now) {
        if (!visible || still) loop.send(PlaybackEvent.Left)
        if (visible) loop.send(PlaybackEvent.Appeared(still))
        if (loop.now != now) return@LaunchedEffect
        if (now is FigurePlayback.Playing) {
            val from = now.start(ends)
            val length = (ends[now.segment] - from) * figure.scene.duration * 1_000
            animate(from.toFloat(), ends[now.segment].toFloat(), animationSpec = tween(length.toInt(), easing = LinearEasing)) { t, _ -> clock.floatValue = t }
            loop.send(PlaybackEvent.Finished(now.run, now.segment))
        } else if (now is FigurePlayback.Resting) {
            delay(FigurePlayback.REST_MS)
            loop.send(PlaybackEvent.Rested(now.run))
        }
    }
    val shown = now.run to (now as? FigurePlayback.Showing)?.step
    val first = remember { shown }
    val fade = remember(shown) { Animatable(if (shown == first || still) 1f else 0f) }
    LaunchedEffect(fade) { fade.animateTo(1f, tween(300, easing = LinearEasing)) }

    val shade = shade()
    Box(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Brush.verticalGradient(figure.ground(shade)))
            .onGloballyPositioned { visible = it.positionInWindow().y + it.size.height / 2 in 0f..window.toFloat() }
            .pressed(loop, still)
            .aspectRatio(figure.scene.aspect.toFloat())
            .graphicsLayer { alpha = fade.value }
            .drawWithCache {
                val painter = FigurePainter(figure, size.width, size.height, density, shade)
                onDrawBehind { drawIntoCanvas { painter.draw(it.nativeCanvas, clock.floatValue.toDouble()) } }
            },
    )
}

/** What a tap does, and what TalkBack says. Without a label the drawing is only for the eye. */
@Composable
private fun Modifier.pressed(loop: FigureLoop, still: Boolean): Modifier {
    val now = loop.now
    val paused = LocalFigures.current.words.paused
    val moving = now is FigurePlayback.Playing || now is FigurePlayback.Resting
    val press = if (still || now is FigurePlayback.Ready || now is FigurePlayback.Away) this else
        clickable(interactionSource = null, indication = null, onClickLabel = loop.figure.pauseLabel.takeIf { moving }, role = Role.Button) { loop.send(PlaybackEvent.Pressed) }
    val label = loop.figure.label ?: return press.clearAndSetSemantics {}
    return press.semantics {
        contentDescription = label
        if (now is FigurePlayback.Paused) stateDescription = paused
    }
}

