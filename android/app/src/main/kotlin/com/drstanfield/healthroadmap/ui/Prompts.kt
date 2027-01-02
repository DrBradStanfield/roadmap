package com.drstanfield.healthroadmap.ui

import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.PromptHistory
import com.drstanfield.healthroadmap.onboarding.PromptRules
import com.drstanfield.healthroadmap.onboarding.Tour
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.ui.Prompt.*
import com.drstanfield.healthroadmap.values.Values
import kotlinx.coroutines.delay

internal sealed interface Prompt {
    data object Idle : Prompt
    data object WaitingBackup : Prompt
    data object WaitingReview : Prompt
    data object Backup : Prompt
    data object Review : Prompt
}

internal enum class PromptEvent { Elapsed, Close }
internal data class Moment(val quiet: Boolean, val disconnected: Boolean, val card: Boolean)

internal fun transition(state: Prompt, event: PromptEvent): Prompt = when (event) {
    PromptEvent.Close -> Idle
    PromptEvent.Elapsed -> when (state) {
        WaitingBackup -> Backup
        WaitingReview -> Review
        else -> state
    }
}

internal fun transition(state: Prompt, history: PromptHistory, moment: Moment, rules: PromptRules, version: String, canReview: Boolean = true): Prompt = when {
    state == Backup && moment.disconnected -> Backup
    !moment.quiet -> Idle
    moment.disconnected && !history.offered && history.saves >= rules.saves -> WaitingBackup
    canReview && moment.card && history.days.size >= rules.days && history.version != version -> WaitingReview
    else -> Idle
}

internal fun quietForPrompts(pages: List<Page>, sheet: SyncSheet, tour: Tour, values: Values, about: AboutYou) =
    pages.isEmpty() && sheet == SyncSheet.Closed && (tour == Tour.New || tour == Tour.Done) &&
        values is Values.Idle && values.words == null && about == AboutYou.Showing()

private val promptSaver = Saver<Prompt, String>(
    save = { if (it == Backup) "backup" else null },
    restore = { Backup },
)

internal val LocalPrompts = compositionLocalOf<RecordStore?> { null }

@Composable
internal fun Prompts(list: LazyListState, health: Health) {
    val store = LocalPrompts.current ?: return
    val rules = store.promptRules ?: return
    val history by store.prompts.collectAsState()
    val activity = LocalActivity.current as? ComponentActivity ?: return
    val lifecycle by activity.lifecycle.currentStateFlow.collectAsState()
    val sync = LocalSync.current?.takeIf { it.canOffer }
    val card by remember(list, health) {
        val keys = health.lines.filter { it.content is Content.Card }.mapTo(mutableSetOf<Any>()) { it.key }
        derivedStateOf { list.layoutInfo.visibleItemsInfo.any { keys.contains(it.key) } }
    }
    val front = lifecycle == Lifecycle.State.RESUMED && LocalWindowInfo.current.isWindowFocused
    val ready = sync == null || sync.signIn == SignInState.None
    val moment = Moment(front && ready, sync?.status?.status == "onPhone" && store.latestSync?.provider == null, card)
    Invitations(history, rules, moment, sync, store::claim)
}

@Composable
internal fun Invitations(
    history: PromptHistory, rules: PromptRules, moment: Moment, sync: SyncControls?,
    claim: (PromptHistory, PromptHistory) -> Boolean, review: (() -> Unit)? = null,
) {
    var state by rememberSaveable(stateSaver = promptSaver) { mutableStateOf<Prompt>(Idle) }
    val version = BuildConfig.VERSION_NAME
    val next = transition(state, history, moment, rules, version, review != null)
    val presenter by rememberUpdatedState(review)
    LaunchedEffect(next, history) {
        state = next
        val seconds = when (next) {
            WaitingBackup -> rules.backupSeconds
            WaitingReview -> rules.reviewSeconds
            else -> return@LaunchedEffect
        }
        delay(seconds * 1000)
        val shown = transition(state, PromptEvent.Elapsed)
        val spent = when (shown) {
            Backup -> history.copy(offered = true)
            Review -> if (presenter != null) history.copy(version = version) else return@LaunchedEffect
            else -> return@LaunchedEffect
        }
        if (claim(history, spent)) {
            state = shown
            if (shown == Review) presenter?.invoke()
        }
    }
    if (state == Backup && sync != null) {
        fun close() { state = transition(state, PromptEvent.Close) }
        BackupOffer(sync, ::close)
    }
}

@Composable
private fun BackupOffer(sync: SyncControls, close: () -> Unit) {
    val words = sync.words
    BottomSheet(false, close) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally,
        ) {
            Icon(painterResource(R.drawable.second_copy), null, tint = MaterialTheme.colorScheme.primary)
            Text(words.getValue("backupTitle"), style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
            Text(words.getValue("backupDetail"), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            Button({
                close()
                sync.send(SyncEvent.Open)
            }) { Text(words.getValue("backUp")) }
            TextButton(close) { Text(words.getValue("notNow")) }
        }
    }
}
