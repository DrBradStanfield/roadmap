package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.RowTints

@Composable
fun RoadmapApp(state: HealthState, tints: RowTints, open: (Page) -> Unit, back: () -> Unit) {
    CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onBackground) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding()) {
            when (state) {
                HealthState.Loading -> Waiting()
                HealthState.Failed -> Unavailable()
                is HealthState.Shown -> Pages(state, tints, open, back)
            }
        }
    }
}

@Composable
private fun Pages(state: HealthState.Shown, tints: RowTints, open: (Page) -> Unit, back: () -> Unit) {
    val kept = rememberSaveableStateHolder()
    val leave = {
        state.pages.lastOrNull()?.let { kept.removeState(it.key) }
        back()
    }
    BackHandler(state.pages.isNotEmpty(), leave)
    AnimatedContent(state.pages.lastOrNull(), contentKey = { it?.key ?: MY_HEALTH }, label = "page") { page ->
        kept.SaveableStateProvider(page?.key ?: MY_HEALTH) {
            when (page) {
                null -> HealthList(state.health, tints, open)
                is Page.Measure -> PageFrame(page.row.label, leave) { page.read.Shown { MeasurePage(page.row, it, tints, open) } }
                is Page.Question -> PageFrame(null, leave) { QuestionPage(page.card, page.guide, open) }
                is Page.Guide -> PageFrame(page.link.title, leave) { page.read.Shown { GuidePage(it) } }
            }
        }
    }
}

@Composable
private fun PageFrame(title: String?, back: () -> Unit, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageBar(title, back)
        content()
    }
}

@Composable
private fun <T> Load<T>.Shown(content: @Composable (T) -> Unit) = when (this) {
    Load.Loading -> Waiting()
    Load.Failed -> Unavailable()
    is Load.Shown -> content(value)
}

@Composable
private fun Waiting() {
    val words = stringResource(R.string.loading)
    Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = words }) }
}

@Composable
private fun Unavailable() {
    Box(Modifier.fillMaxSize().padding(24.dp), Alignment.Center) { Text(stringResource(R.string.failed), style = MaterialTheme.typography.bodyLarge) }
}

private const val MY_HEALTH = "myHealth"
