package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListLayoutInfo
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.Button
import com.drstanfield.healthroadmap.upload.LocalUploads
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.drstanfield.healthroadmap.engine.filled
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.onboarding.Tip
import com.drstanfield.healthroadmap.onboarding.TipAction
import com.drstanfield.healthroadmap.onboarding.Tour
import com.drstanfield.healthroadmap.onboarding.TourEvent
import com.drstanfield.healthroadmap.onboarding.TourPlan
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

internal class TourControls(val state: Tour, val send: (TourEvent.AtList) -> Unit)
internal val LocalTour = compositionLocalOf { TourControls(Tour.New) {} }

@Composable
internal fun tourAnchor(health: Health, list: LazyListState, plan: TourPlan, controls: TourControls): Int {
    val state = controls.state
    val place = (state as? Tour.Active)?.place
    val tip = place?.let { plan.tips.getOrNull(it.index) }
    val index = remember(health, tip) { tip?.anchor(health) ?: -1 }
    val minimum = with(LocalDensity.current) { plan.visible.dp.roundToPx() }
    val instant = still()
    val visible = remember(list, index, minimum) {
        derivedStateOf { !list.isScrollInProgress && list.sees(index, minimum) }
    }
    LaunchedEffect(state, health, instant, minimum) {
        fun send(action: TipAction) = controls.send(TourEvent.AtList(state, action, plan))
        when {
            state == Tour.Returning -> {
                list.bring(0, 0, instant)
                send(TipAction.Top)
            }
            place == null -> Unit
            index < 0 || place.saves >= plan.saves -> send(TipAction.Missing)
            state is Tour.Bringing -> {
                list.rest()
                while (!visible.value) {
                    val room = (list.layoutInfo.bottom - minimum).coerceAtLeast(0)
                    val offset = if (tip?.step == "bloodTests") 0 else -room / 2
                    list.bring(index, offset, instant)
                }
                send(TipAction.Visible)
            }
            else -> {
                list.rest()
                if (state is Tour.Showing) snapshotFlow { !list.isScrollInProgress && !visible.value }.first { it }
                send(if (visible.value) TipAction.Visible else TipAction.OffScreen)
            }
        }
    }
    return if (state is Tour.Showing && visible.value) index else -1
}

private val LazyListLayoutInfo.bottom get() = viewportEndOffset - afterContentPadding

private suspend fun LazyListState.rest() {
    snapshotFlow { !isScrollInProgress && layoutInfo.bottom > 0 && layoutInfo.visibleItemsInfo.isNotEmpty() }.first { it }
}

private fun LazyListState.sees(index: Int, minimum: Int): Boolean {
    val info = layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == index } ?: return false
    val bottom = info.bottom
    return minOf(bottom, item.offset + item.size) - maxOf(0, item.offset) >= minOf(minimum, item.size, bottom) && bottom > 0
}

// A drag cancels the scroll. Keep watching the list until the drag has ended.
private suspend fun LazyListState.bring(index: Int, offset: Int, instant: Boolean) = coroutineScope {
    launch { if (instant) scrollToItem(index, offset) else animateScrollToItem(index, offset) }.join()
    rest()
}

@Composable
internal fun TourTip(plan: TourPlan, controls: TourControls) {
    val state = controls.state as? Tour.Showing ?: return
    val tip = plan.tips[state.place.index]
    val last = state.place.index == plan.tips.lastIndex
    val spoken = phoneWord("tour.spoken").filled("index" to "${state.place.index + 1}", "count" to "${plan.tips.size}")
    val large = LocalDensity.current.fontScale >= 1.5f
    fun send(action: TipAction) = controls.send(TourEvent.AtList(state, action, plan))
    Popup(
        popupPositionProvider = TipPosition(tip.step == "snapshot" && !large),
        onDismissRequest = { send(TipAction.Close) },
        properties = PopupProperties(focusable = true),
    ) {
        Surface(Modifier.padding(12.dp).widthIn(max = 440.dp).fillMaxWidth(), shape = MaterialTheme.shapes.large, shadowElevation = 8.dp) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val uploads = LocalUploads.current.takeIf { last }
                val line = if (last) phoneWord("tour.bloodTests") else tip.line
                Text(if (uploads == null) line else line + pageWords().uploadTip.removePrefix(tip.line), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                if (uploads != null) {
                    Button({
                        send(TipAction.Close)
                        uploads.open()
                    }, Modifier.spokenAction(pageWords().uploadHint), enabled = uploads.ready(LocalSync.current?.status)) { Text(uploads.word("label")) }
                }
                Buttons(tip, spoken, if (last) phoneWord("tour.done") else phoneWord("tour.next"), large, ::send)
            }
        }
    }
}

@Composable
private fun Buttons(tip: Tip, spoken: String, title: String, large: Boolean, send: (TipAction) -> Unit) {
    val count = @Composable { Text(tip.counter, Modifier.clearAndSetSemantics { contentDescription = spoken }) }
    val next = @Composable { TextButton({ send(TipAction.Close) }) { Text(title) } }
    val skip = @Composable { if (tip.skip != null) TextButton({ send(TipAction.Skip) }) { Text(phoneWord("tour.skip")) } }
    if (large) {
        count()
        next()
        skip()
    } else {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f), Alignment.CenterStart) { skip() }
            count()
            Box(Modifier.weight(1f), Alignment.CenterEnd) { next() }
        }
    }
}

private class TipPosition(val above: Boolean) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
        val before = anchorBounds.top - popupContentSize.height
        val bottom = (windowSize.height - popupContentSize.height).coerceAtLeast(0)
        val y = if (before >= 0 && (above || anchorBounds.bottom > bottom)) before else anchorBounds.bottom
        return IntOffset((windowSize.width - popupContentSize.width) / 2, y.coerceIn(0, bottom))
    }
}
