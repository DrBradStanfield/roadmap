package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.engineupdates.Cards
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health

internal class ProductPositions(private val list: LazyListState) {
    val screen = mutableIntStateOf(0)
    private val heights = mutableStateMapOf<String, Int>()

    fun measure(key: String) = Modifier.onSizeChanged { heights[key] = it.height }
    fun restore(index: Int) = list.requestScrollToItem(index)

    val spanning = derivedStateOf {
        val view = list.layoutInfo
        view.visibleItemsInfo.firstOrNull {
            val bottom = it.offset + it.size
            bottom > screen.intValue - view.afterContentPadding &&
                bottom - ((it.key as? String)?.let(heights::get) ?: 0) <= view.viewportStartOffset
        }?.key
    }
}

@Composable
internal fun ProductFrame(positions: ProductPositions, cards: MutableState<Cards>, health: Health, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().onSizeChanged { positions.screen.intValue = it.height }) {
        Box(Modifier.weight(1f)) { content() }
        val key = positions.spanning.value as? String ?: return@Column
        if (key !in cards.value.keys) return@Column
        val index = health.lines.indexOfFirst { it.key == key }
        val item = health.lines.getOrNull(index)?.content as? Content.Supplement ?: return@Column
        val close = productControls().close
        Button(CardOpening(cards, key, positions, index)::close, Modifier.align(Alignment.End).navigationBarsPadding().padding(horizontal = 16.dp).semantics {
            contentDescription = "$close ${item.row.title}"
        }) { Text(close, Modifier.clearAndSetSemantics {}) }
    }
}
