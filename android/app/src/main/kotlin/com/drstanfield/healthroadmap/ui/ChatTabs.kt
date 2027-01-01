package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.chat.ChatPlace.Tap
import kotlinx.coroutines.launch

@Composable
internal fun ChatTabs(model: ChatModel, consent: ChatConsent, kept: SaveableStateRegistry,
    health: @Composable (SaveableStateRegistry) -> Unit,
) = CompositionLocalProvider(LocalSaveableStateRegistry provides kept) {
    val tabs = rememberSaveableStateHolder()
    val assets = LocalContext.current.assets
    val table = remember { ChatTable(assets.open("shared-chat.json").bufferedReader().use { it.readText() }) }
    val sharing by consent.state.collectAsState()
    val state by model.state.collectAsState()
    val place = state.place
    val scroll = rememberSaveable(state.id, state.generation, saver = ScrollState.Saver) { ScrollState(0) }
    val historyScroll = key(state.generation, place == ChatPlace.History) { rememberScrollState() }
    val consentScroll = key(sharing) { rememberScrollState() }
    val home = place == ChatPlace.Health
    SelectionFeedback(home)
    Surface {
        Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
            Box(Modifier.weight(1f)) {
                if (home) tabs.SaveableStateProvider("health") { health(checkNotNull(LocalSaveableStateRegistry.current)) }
                else CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
                    BackHandler { model.go(if (place == ChatPlace.Conversation) Tap.Health else Tap.Chat) }
                    Column(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = 16.dp)) {
                        when (sharing) {
                            Sharing.Agreed -> if (place == ChatPlace.History) {
                                History(state, table, model, historyScroll) { model.go(Tap.Chat) }
                            } else {
                                Toolbar(state, table, model, consent)
                                Conversation(state, table, model, scroll)
                            }
                            else -> Consent(sharing, table, consent, consentScroll)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().selectableGroup()) {
                TabLabel(stringResource(R.string.my_health), home) { model.go(Tap.Health) }
                TabLabel(phoneWord("chat.chat"), !home) { model.go(Tap.Chat) }
            }
        }
    }
}

@Composable
private fun RowScope.TabLabel(title: String, selected: Boolean, tap: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(Modifier.weight(1f).background(if (selected) colors.secondaryContainer else colors.surface)
        .selectable(selected, role = Role.Tab, onClick = tap).padding(14.dp), Alignment.Center) {
        Text(title, color = if (selected) colors.onSecondaryContainer else colors.onSurface)
    }
}

@Composable
private fun Consent(sharing: Sharing, table: ChatTable, consent: ChatConsent, scroll: ScrollState) {
    val words = table::words
    Column(Modifier.verticalScroll(scroll).padding(vertical = 16.dp), Arrangement.spacedBy(16.dp)) {
        when (sharing) {
            Sharing.Ask -> {
                Text(words("before"), style = MaterialTheme.typography.headlineSmall)
                Text(words("education"))
                Text(words("sharing"))
                Button({ consent.change(Sharing.Action.Agree) }, Modifier.fillMaxWidth()) { Text(words("agree")) }
            }
            is Sharing.Failed -> {
                Text(words("TryAgainLater"))
                Button({ consent.change(sharing.action) }) { Text(words("retry")) }
            }
            else -> {
                val loading = stringResource(R.string.loading)
                CircularProgressIndicator(Modifier.semantics { contentDescription = loading })
            }
        }
    }
}

@Composable
private fun Toolbar(state: ChatState, table: ChatTable, model: ChatModel, consent: ChatConsent) {
    val words = table::words
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
        TextButton({ model.history(); model.go(Tap.History) }, enabled = !state.busy) { Text(phoneWord("chat.history")) }
        Box {
            TextButton({ model.go(Tap.Menu) }, enabled = !state.busy) { Text(words("menu")) }
            DropdownMenu(state.place == ChatPlace.Menu, { model.go(Tap.Chat) }) {
                DropdownMenuItem({ Text(phoneWord("chat.newChat")) }, { model.go(Tap.Chat); model.newChat() })
                DropdownMenuItem({ Text(words("withdraw")) }, { model.go(Tap.Chat); consent.change(Sharing.Action.Withdraw) })
            }
        }
    }
}

@Composable
private fun History(state: ChatState, table: ChatTable, model: ChatModel, scroll: ScrollState, close: () -> Unit) {
    val words = table::words
    val scope = rememberCoroutineScope()
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(phoneWord("chat.history"), style = MaterialTheme.typography.titleMedium)
        TextButton(close) { Text(phoneWord("common.done")) }
    }
    Column(Modifier.verticalScroll(scroll)) {
        when (val list = state.history) {
            HistoryList.Unavailable -> Text(words("unavailable"))
            is HistoryList.Loaded -> {
                if (list.rows.isEmpty()) Text(phoneWord("chat.empty"))
                for (row in list.rows) key(row.id) {
                    val swipe = rememberSwipeToDismissBoxState()
                    val remove = { model.delete(row.id) }
                    val title = row.title.ifEmpty { phoneWord("chat.chat") }
                    val delete = words("delete")
                    SwipeToDismissBox(swipe, backgroundContent = {
                        Box(Modifier.fillMaxSize().clearAndSetSemantics {}, Alignment.CenterEnd) { Text(delete) }
                    },
                        enableDismissFromStartToEnd = false, onDismiss = { remove(); scope.launch { swipe.reset() } }) {
                        TextButton({ model.open(row.id); close() }, Modifier.fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surface).semantics {
                                customActions = listOf(CustomAccessibilityAction("$delete $title") { remove(); true })
                            }) { Text(title) }
                    }
                    if (row.id in state.undeleted) Text(words("kept"), Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}
