package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.RowTints
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.deleting
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.values.ValuesEvent

/** `cover` stands over everything but a record that will not open and Delete all my data. What an erase asks or says stands over that too. */
@Composable
fun RoadmapApp(
    state: HealthState,
    tints: RowTints,
    values: ValueControls,
    erase: EraseControls,
    screenings: ScreeningControls,
    supplements: SupplementControls,
    medicines: MedicineControls,
    figure: suspend (LibraryFigureKey) -> Figure?,
    open: (Page) -> Unit,
    kept: SaveableStateRegistry? = null,
    aboutYou: @Composable (Health) -> Unit = {},
    dismiss: ((AlcoholWords) -> Unit)? = {},
    cover: (@Composable () -> Unit)? = null,
    back: () -> Unit,
) {
    val figures = remember(figure) { Figures(values.words.figureWords, figure) }
    // Never Compose's own registry: Android keeps that one outside the app, and it would name each open test and guide.
    CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onBackground, LocalSaveableStateRegistry provides kept, LocalFigures provides figures) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding()) {
            when {
                state is HealthState.Closed -> if (state.deleting) {
                    BackHandler(onBack = back)
                    DeletePage(erase, back)
                } else {
                    Message(state.record.heading, state.record.words) {
                        Spacer(Modifier.height(16.dp))
                        DeleteRow(erase.words) { open(Page.Delete) }
                    }
                }
                cover != null && !state.deleting -> cover()
                state is HealthState.Shown -> key(state.health.erase) { Pages(state, tints, values, erase, screenings, supplements, medicines, open, aboutYou, dismiss, back) }
                else -> Waiting()
            }
        }
        EraseOver(erase)
    }
}

@Composable
private fun Pages(state: HealthState.Shown, tints: RowTints, values: ValueControls, erase: EraseControls, screenings: ScreeningControls, supplements: SupplementControls, medicines: MedicineControls, open: (Page) -> Unit, aboutYou: @Composable (Health) -> Unit, dismiss: ((AlcoholWords) -> Unit)?, back: () -> Unit) {
    val kept = rememberSaveableStateHolder()
    val leave = {
        state.pages.lastOrNull()?.let { kept.removeState(it.key) }
        back()
    }
    BackHandler(state.pages.isNotEmpty(), leave)
    // A sheet that closes goes at once: what is left of it on screen would take taps meant for the page.
    AnimatedContent(
        values.over ?: screenings.test ?: supplements.open ?: medicines.state as? Medicines.Open,
        transitionSpec = { if (targetState == null) EnterTransition.None togetherWith ExitTransition.None else slideInVertically { it } togetherWith ExitTransition.KeepUntilTransitionsFinished },
        contentKey = { it?.javaClass },
        label = "sheet",
    ) { over ->
        if (over is Values.Searching) return@AnimatedContent TestSearchPage(over.search, values)
        if (over is Values.Open) return@AnimatedContent ValueSheetPage(over.sheet, values.words, values.send)
        if (over is Screenings.Testing) return@AnimatedContent TestPage(over, screenings)
        if (over is Supplements.Open) return@AnimatedContent SupplementPageShown(over.page, supplements)
        if (over is Medicines.Open) return@AnimatedContent MedicinePage(over.sheet, medicines)
        AnimatedContent(state.pages.lastOrNull(), contentKey = { it?.key ?: MY_HEALTH }, label = "page") { page ->
            kept.SaveableStateProvider(page?.key ?: MY_HEALTH) { PageShown(page, state, tints, values, erase, screenings, supplements, medicines, open, aboutYou, dismiss, leave) }
        }
    }
    (values.state as? Values.Removing)?.removal?.run { RemoveDialog(words.title, value.body, words.remove, words.keep, { values.send(ValuesEvent.Confirmed) }) { values.send(ValuesEvent.Closed) } }
    ScreeningOver(screenings)
    SupplementsOver(supplements)
}

@Composable
private fun PageShown(page: Page?, state: HealthState.Shown, tints: RowTints, values: ValueControls, erase: EraseControls, screenings: ScreeningControls, supplements: SupplementControls, medicines: MedicineControls, open: (Page) -> Unit, aboutYou: @Composable (Health) -> Unit, dismiss: ((AlcoholWords) -> Unit)?, leave: () -> Unit) = when (page) {
    null -> HealthList(state.health, tints, values, supplements, medicines, open, dismiss)
    is Page.Measure -> PageFrame(page.row.label, leave, { AddValue((page.read as? Load.Shown)?.value, values) }) {
        page.read.Shown { MeasurePage(page.row, it, tints, values, open) }
    }
    is Page.Question -> PageFrame(null, leave) { QuestionPage(page.card, page.guide, open) }
    is Page.Screening -> PageFrame(page.content.line.title, leave) { page.content.line.page?.let { ScreeningPage(page, it, state.health, tints, screenings, open) } }
    Page.AboutYou -> PageFrame(SharedWords.ABOUT_YOU, leave) { aboutYou(state.health) }
    Page.Delete -> DeletePage(erase, leave)
    is Page.Guide -> PageFrame(page.link.title, leave) { page.read.Shown { GuidePage(it) } }
}

@Composable
private fun PageFrame(title: String?, back: () -> Unit, action: @Composable () -> Unit = {}, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageBar(title, back, action = action)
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
internal fun Waiting() {
    val words = stringResource(R.string.loading)
    Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.semantics { contentDescription = words }) }
}

@Composable
internal fun Unavailable() = Message(null, stringResource(R.string.failed))

@Composable
private fun Message(heading: String?, words: String? = null, under: @Composable () -> Unit = {}) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        heading?.let { Text(it, Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = MaterialTheme.typography.headlineSmall) }
        words?.let { Text(it, style = MaterialTheme.typography.bodyLarge) }
        under()
    }
}

private const val MY_HEALTH = "myHealth"
