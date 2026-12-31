package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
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
internal fun ChatTabs(model: ChatModel, consent: ChatConsent, health: @Composable () -> Unit) {
    val assets = LocalContext.current.assets
    val table = remember { ChatTable(assets.open("shared-chat.json").bufferedReader().use { it.readText() }) }
    val sharing by consent.state.collectAsState()
    val state by model.state.collectAsState()
    val place = state.place
    val scroll = remember(state.id, state.generation) { ScrollState(0) }
    val home = place == ChatPlace.Health
    Surface {
        Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
            Box(Modifier.weight(1f)) {
                if (home) health()
                else CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
                    BackHandler { model.go(if (place == ChatPlace.Conversation) Tap.Health else Tap.Chat) }
                    Column(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = 16.dp)) {
                        when (sharing) {
                            Sharing.Agreed -> if (place == ChatPlace.History) {
                                History(state, table, model) { model.go(Tap.Chat) }
                            } else {
                                Toolbar(state, table, model, consent)
                                Conversation(state, table, model, scroll)
                            }
                            else -> Consent(sharing, table, consent)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().selectableGroup()) {
                TabLabel(stringResource(R.string.my_health), home) { model.go(Tap.Health) }
                TabLabel(table.words("chat"), !home) { model.go(Tap.Chat) }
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
private fun Consent(sharing: Sharing, table: ChatTable, consent: ChatConsent) {
    val words = table::words
    Column(Modifier.verticalScroll(remember { ScrollState(0) }).padding(vertical = 16.dp), Arrangement.spacedBy(16.dp)) {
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
            else -> CircularProgressIndicator()
        }
    }
}

@Composable
private fun Toolbar(state: ChatState, table: ChatTable, model: ChatModel, consent: ChatConsent) {
    val words = table::words
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
        TextButton({ model.history(); model.go(Tap.History) }, enabled = !state.turn.busy) { Text(words("history")) }
        Box {
            TextButton({ model.go(Tap.Menu) }, enabled = !state.turn.busy) { Text(words("menu")) }
            DropdownMenu(state.place == ChatPlace.Menu, { model.go(Tap.Chat) }) {
                DropdownMenuItem({ Text(words("newChat")) }, { model.go(Tap.Chat); model.newChat() })
                DropdownMenuItem({ Text(words("withdraw")) }, { model.go(Tap.Chat); consent.change(Sharing.Action.Withdraw) })
            }
        }
    }
}

@Composable
private fun History(state: ChatState, table: ChatTable, model: ChatModel, close: () -> Unit) {
    val words = table::words
    val scope = rememberCoroutineScope()
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
        Text(words("history"), style = MaterialTheme.typography.titleMedium)
        TextButton(close) { Text(words("done")) }
    }
    Column(Modifier.verticalScroll(remember { ScrollState(0) })) {
        when (val list = state.history) {
            HistoryList.Unavailable -> Text(words("unavailable"))
            is HistoryList.Loaded -> {
                if (list.rows.isEmpty()) Text(words("empty"))
                for (row in list.rows) key(row.id) {
                    val swipe = rememberSwipeToDismissBoxState()
                    val remove = { model.delete(row.id) }
                    SwipeToDismissBox(swipe, backgroundContent = { Text(words("delete"), Modifier.clearAndSetSemantics {}) },
                        enableDismissFromStartToEnd = false, onDismiss = { remove(); scope.launch { swipe.reset() } }) {
                        TextButton({ model.open(row.id); close() }, Modifier.weight(1f).background(MaterialTheme.colorScheme.surface)) {
                            Text(row.title.ifEmpty { words("chat") })
                        }
                        TextButton(remove) { Text(words("delete")) }
                    }
                    if (row.id in state.undeleted) Text(words("kept"), Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}
