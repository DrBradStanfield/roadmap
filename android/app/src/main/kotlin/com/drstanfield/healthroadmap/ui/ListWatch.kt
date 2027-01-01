package com.drstanfield.healthroadmap.ui

import android.os.SystemClock.elapsedRealtime
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import com.drstanfield.healthroadmap.engineupdates.Cards
import com.drstanfield.healthroadmap.engineupdates.Input
import com.drstanfield.healthroadmap.engineupdates.ListFacts
import com.drstanfield.healthroadmap.engineupdates.ListMotion
import com.drstanfield.healthroadmap.engineupdates.SwapFacts
import com.drstanfield.healthroadmap.engineupdates.Update

internal class ListWatch {
    var quiet: (Update, SwapFacts) -> Boolean = { _, _ -> false }
}

internal val LocalListWatch = staticCompositionLocalOf<ListWatch?> { null }

private val cardsSaver = listSaver<Cards, String>(
    save = { it.keys.toList() },
    restore = { it.fold<String, Cards>(Cards.Closed) { cards, key -> cards.transition(key, true) } },
)

@Composable
internal fun rememberCards() = rememberSaveable(stateSaver = cardsSaver) { mutableStateOf<Cards>(Cards.Closed) }

internal class CardOpening(private val cards: MutableState<Cards>, private val key: String, private val products: ProductPositions? = null, private val index: Int = 0) {
    val body get() = products?.measure(key) ?: Modifier

    fun close() {
        value = false
        products?.restore(index)
    }

    var value: Boolean
        get() = key in cards.value.keys
        set(open) { cards.value = cards.value.transition(key, open) }
}

private class Motion {
    var state: ListMotion = ListMotion.Still(elapsedRealtime())
        private set

    fun send(input: Input, active: Boolean) {
        state = state.transition(input, active, elapsedRealtime())
    }
}

@Composable
internal fun Modifier.watchList(list: LazyListState, cards: MutableState<Cards>, keys: Set<String>): Modifier {
    val watch = LocalListWatch.current ?: return this
    val motion = remember(list) { Motion() }
    DisposableEffect(watch, list, keys) {
        val check: (Update, SwapFacts) -> Boolean = { update, work ->
            val top = !list.isScrollInProgress && list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset == 0
            ListFacts(motion.state, top, cards.value.keys.intersect(keys)).quiet(update, elapsedRealtime(), work)
        }
        watch.quiet = check
        onDispose { if (watch.quiet === check) watch.quiet = { _, _ -> false } }
    }
    LaunchedEffect(list) {
        snapshotFlow { Triple(list.isScrollInProgress, list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset) }
            .collect { motion.send(Input.Scroll, it.first) }
    }
    return pointerInput(motion) {
        try {
            awaitPointerEventScope {
                while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    motion.send(Input.Touch, event.changes.any { it.pressed })
                }
            }
        } finally {
            motion.send(Input.Touch, false)
        }
    }
}
