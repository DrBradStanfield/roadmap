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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.pullToRefresh
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.record.Pull
import com.drstanfield.healthroadmap.record.PullParts
import com.drstanfield.healthroadmap.record.StoreState
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import com.drstanfield.healthroadmap.health.available
import com.drstanfield.healthroadmap.health.belowSheet
import com.drstanfield.healthroadmap.health.deleting
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent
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
    drawn: (Health) -> Unit = {},
    back: () -> Unit,
) {
    val figures = remember(figure) { Figures(values.words.figureWords, figure) }
    // Never Compose's own registry: Android keeps that one outside the app, and it would name each open test and guide.
    CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onBackground, LocalSaveableStateRegistry provides kept, LocalFigures provides figures) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).statusBarsPadding()) {
            when {
                state is HealthState.Closed -> {
                    BackHandler(state.pages.isNotEmpty(), back)
                    when (state.pages.lastOrNull()) {
                        Page.Delete -> DeletePage(erase, back)
                        Page.AboutYou -> SettingsFrame(back) {
                            SettingsList(erase.words, null, true, { open(Page.Delete) }) {
                                Text(state.record.heading, style = MaterialTheme.typography.titleMedium)
                                Quiet(state.record.words)
                            }
                        }
                        else -> Message(state.record.heading, state.record.words) {
                            TextButton({ open(Page.AboutYou) }) { Text(pageWords().settings) }
                            SyncButton()
                        }
                    }
                }
                cover != null && !state.deleting -> cover()
                state is HealthState.Shown -> key(state.health.erase) { Pages(state, tints, values, erase, screenings, supplements, medicines, open, aboutYou, dismiss, drawn, back) }
                else -> Waiting()
            }
        }
        EraseOver(erase)
    }
}

@Composable
private fun Pages(state: HealthState.Shown, tints: RowTints, values: ValueControls, erase: EraseControls, screenings: ScreeningControls, supplements: SupplementControls, medicines: MedicineControls, open: (Page) -> Unit, aboutYou: @Composable (Health) -> Unit, dismiss: ((AlcoholWords) -> Unit)?, drawn: (Health) -> Unit, back: () -> Unit) {
    val kept = rememberSaveableStateHolder()
    val leave = {
        state.pages.lastOrNull()?.let { kept.removeState(it.key) }
        back()
    }
    val below = state.pages.belowSheet
    val sheet = state.pages.drop(below.size)
    val shown = @Composable { page: Page?, close: () -> Unit ->
        kept.SaveableStateProvider(page?.key ?: MY_HEALTH) { PageShown(page, state, tints, values, erase, screenings, supplements, medicines, open, aboutYou, dismiss, drawn, close) }
    }
    BackHandler(state.pages.isNotEmpty(), leave)
    Over(values.over ?: supplements.open ?: medicines.state as? Medicines.Open) { over ->
        if (over is Values.Searching) return@Over TestSearchPage(over.search, values)
        if (over is Values.Moving) return@Over MoveTestSheet(over, values)
        if (over is Values.Open) return@Over ValueSheetPage(over.sheet, values.words, values.send)
        if (over is Supplements.Open) return@Over SupplementPageShown(over.page, supplements)
        if (over is Medicines.Open) return@Over MedicinePage(over.sheet, medicines)
        AnimatedContent(below.lastOrNull(), contentKey = { it?.key ?: MY_HEALTH }, label = "page") { shown(it, leave) }
    }
    val test = screenings.test
    if (sheet.isNotEmpty() || test != null) {
        val close = {
            screenings.send(ScreeningsEvent.Closed)
            sheet.forEach { kept.removeState(it.key) }
            repeat(sheet.size) { back() }
        }
        BottomSheet(busy = test?.entry?.busy == true, close) { hide ->
            BackHandler(sheet.size > 1, leave)
            Over(test) { over ->
                if (over != null) TestPage(over, screenings) else AnimatedContent(sheet.lastOrNull(), contentKey = { it?.key }, label = "sheet's page") { page ->
                    page?.let { shown(it, if (it is Page.Screening) hide else leave) }
                }
            }
        }
    }
    (values.state as? Values.Removing)?.removal?.run { RemoveDialog(words.title, value.body, words.remove, words.keep, { values.send(ValuesEvent.Confirmed) }) { values.send(ValuesEvent.Closed) } }
    ScreeningOver(screenings)
    SupplementsOver(supplements)
    supplements.refusal?.let { (key, words) -> MessageDialog(words, notSaved = true) { supplements.read(key) } }
}

/** What slides up over a page. It goes at once when it closes: what is left of it on screen would take taps meant for the page. */
@Composable
private fun <T : Any> Over(over: T?, content: @Composable (T?) -> Unit) = AnimatedContent(
    over,
    transitionSpec = { if (targetState == null) EnterTransition.None togetherWith ExitTransition.None else slideInVertically { it } togetherWith ExitTransition.KeepUntilTransitionsFinished },
    contentKey = { it?.run { javaClass } },
    label = "over",
) { content(it) }

@Composable
private fun PageShown(page: Page?, state: HealthState.Shown, tints: RowTints, values: ValueControls, erase: EraseControls, screenings: ScreeningControls, supplements: SupplementControls, medicines: MedicineControls, open: (Page) -> Unit, aboutYou: @Composable (Health) -> Unit, dismiss: ((AlcoholWords) -> Unit)?, drawn: (Health) -> Unit, leave: () -> Unit) = when (page) {
    null -> RefreshList { HealthList(state.health, tints, values, supplements, medicines, open, dismiss, drawn) }
    is Page.Measure -> PageFrame(page.row.label, leave, { AddValue(page.read.available, values) }) {
        if (page.read == Load.Loading) Waiting() else MeasurePage(page, state.health, tints, values, open)
    }
    is Page.AllData -> PageFrame(phoneWord("history.allTitle"), leave) {
        val read = page.read.available
        if (read != null) AllDataPage(page.row, read, values, values.ready && page.read is Load.Shown)
        else if (page.read is Load.Loading || page.read is Load.Reading) Waiting() else Unavailable()
    }
    is Page.Document -> PageFrame(page.document.typeLabel, leave) { DocumentPage(page.document, values.words.documentWords) }
    is Page.Question -> PageFrame(null, leave) { QuestionPage(page.card, page.guide, open) }
    is Page.Screening -> PageFrame(page.content.line.title, null, { TextButton(leave) { Text(phoneWord("common.done"), style = MaterialTheme.typography.titleMedium) } }) { page.content.line.page?.let { ScreeningPage(page, it, state.health, tints, screenings, open) } }
    is Page.Fitness -> LocalLive.current?.PageFor(page.metric, leave) ?: Unit
    Page.AboutYou -> SettingsFrame(leave) { aboutYou(state.health) }
    Page.Delete -> DeletePage(erase, leave)
    is Page.Guide -> PageFrame(page.link.title, leave) { if (page.read == Load.Failed) MissingGuide() else page.read.Shown { GuidePage(it) } }
}

@Composable
private fun SettingsFrame(done: () -> Unit, content: @Composable () -> Unit) {
    PageFrame(pageWords().settings, null, { TextButton(done) { Text(phoneWord("common.done")) } }, content)
}

@Composable
private fun PageFrame(title: String?, back: (() -> Unit)?, action: @Composable () -> Unit = {}, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageBar(title, back, action = action)
        content()
    }
}

@Composable
private fun <T> Load<T>.Shown(content: @Composable (T) -> Unit) = when (this) {
    Load.Loading, is Load.Reading -> Waiting()
    Load.Failed, is Load.Unread -> Unavailable()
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

internal val LocalRefresh = staticCompositionLocalOf<RecordModel?> { null }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RefreshList(list: @Composable () -> Unit) {
    val model = LocalRefresh.current ?: return list()
    val store = model.store
    val seen = if (store.syncPage == null) null else (store.state.collectAsState().value as? StoreState.Open)?.record?.seen
    val parts = PullParts(
        seen?.takeIf { it.session != null }?.let { suspend { store.pullCloud(it) } },
        LocalLive.current?.let { it::refresh },
        store.updater?.let { it::pull },
    )
    val refreshing = store.pulls.state.collectAsState().value == Pull.Refreshing
    val state = rememberPullToRefreshState()
    Box(Modifier.pullToRefresh(refreshing, state, enabled = parts.available) {
        store.pulls.start(model.viewModelScope, parts)
    }) {
        list()
        PullToRefreshDefaults.Indicator(state, refreshing, Modifier.align(Alignment.TopCenter))
    }
}
