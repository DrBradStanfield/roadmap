package com.drstanfield.healthroadmap.ui

import android.content.ActivityNotFoundException
import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.bridge.CloudStep.Status
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.cloud.signInTab
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.record.Disconnect
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

internal sealed interface SyncSheet {
    data object Closed : SyncSheet
    data object Page : SyncSheet
    data object Connect : SyncSheet
    data class ConnectFailed(val words: String) : SyncSheet
    data object Unsent : SyncSheet
    data object Disconnecting : SyncSheet
    data object DisconnectFailed : SyncSheet
    data object NothingCopied : SyncSheet
    data class Question(val prompt: Disconnect.Question) : SyncSheet
    data class Refused(val words: String) : SyncSheet
}

internal sealed interface SyncEvent {
    data object Open : SyncEvent
    data object Existing : SyncEvent
    data object Close : SyncEvent
    data object Retry : SyncEvent
    data object Opened : SyncEvent
    data object Leave : SyncEvent
    data class Confirm(val prompt: Disconnect.Question) : SyncEvent
    data class Answer(val result: Disconnect) : SyncEvent
    data class Failure(val words: String) : SyncEvent
}

private val SyncSheet.existing get() = this == SyncSheet.Connect || this is SyncSheet.ConnectFailed

internal fun transition(state: SyncSheet, event: SyncEvent): SyncSheet = when (event) {
    SyncEvent.Open -> SyncSheet.Page
    SyncEvent.Existing -> SyncSheet.Connect
    SyncEvent.Close -> if (state == SyncSheet.Disconnecting) state else SyncSheet.Closed
    SyncEvent.Leave -> when (state) {
        SyncSheet.Page, SyncSheet.Unsent, SyncSheet.DisconnectFailed, SyncSheet.NothingCopied, is SyncSheet.Refused -> SyncSheet.Disconnecting
        else -> state
    }
    is SyncEvent.Confirm -> if (state is SyncSheet.Question && state.prompt === event.prompt) SyncSheet.Disconnecting else state
    is SyncEvent.Answer -> if (state != SyncSheet.Disconnecting) state else when (val result = event.result) {
        is Disconnect.Question -> SyncSheet.Question(result)
        Disconnect.Done -> SyncSheet.Page
        Disconnect.NothingCopied -> SyncSheet.NothingCopied
        Disconnect.Unsent -> SyncSheet.Unsent
        Disconnect.Failed -> SyncSheet.DisconnectFailed
    }
    SyncEvent.Retry -> when (state) {
        is SyncSheet.ConnectFailed -> SyncSheet.Connect
        is SyncSheet.Refused -> SyncSheet.Page
        else -> state
    }
    SyncEvent.Opened -> if (state.existing) SyncSheet.Closed else state
    is SyncEvent.Failure -> if (state.existing) SyncSheet.ConnectFailed(event.words) else SyncSheet.Refused(event.words)
}

internal class SyncControls(val provider: String, val words: Map<String, String>, val status: Status, val signIn: SignInState, val send: (SyncEvent) -> Unit) {
    val detail: String? get() = when (status.status) {
        "onPhone" -> words["invite"]
        "connecting", "saving" -> words["sending"]
        "problem" -> status.field("eraseHeldWords")
            ?: when (val kind = status.field("kind")) {
                "sign-in", "too-new", "storage-full", "busy" -> words[kind]
                else -> words["unreachable"]
            }
        else -> null
    }
    val canStart get() = signIn !is SignInState.Exchanging && signIn !is SignInState.Done
}

internal val LocalSync = compositionLocalOf<SyncControls?> { null }

@Composable
internal fun SyncButton(ready: Boolean = true, existing: Boolean = false) {
    val sync = LocalSync.current ?: return
    TextButton({ sync.send(if (existing) SyncEvent.Existing else SyncEvent.Open) }, enabled = ready) {
        Text(sync.words.getValue(if (existing) "existing" else "title"))
    }
}

@Composable
internal fun SyncHost(model: RecordModel, first: FirstRun, content: @Composable () -> Unit) {
    val store = model.store
    val signIns = store.signIns ?: return content()
    val page = store.syncPage ?: return content()
    val snapshot by page.collectAsState(null)
    val provider = snapshot?.provider ?: signIns.keys.first()
    val signIn = signIns.getValue(provider)
    val context = LocalContext.current
    val words = remember { Json.decodeFromString<Map<String, String>>(context.assets.open("sync-page.json").bufferedReader().use { it.readText() }) }
    val attempt by signIn.collectAsState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(store) { store.connectionRefused.collect { model.sync(SyncEvent.Failure(it)) } }
    LaunchedEffect(attempt) {
        if (attempt is SignInState.Failed && model.sheet == SyncSheet.Closed) {
            model.sync(if (first is FirstRun.Welcome) SyncEvent.Existing else SyncEvent.Open)
        }
    }
    LaunchedEffect(first) { if (first == FirstRun.Done || first is FirstRun.Asking || first == FirstRun.Failed) model.sync(SyncEvent.Opened) }
    val status = snapshot?.answer ?: return content()
    val sync = SyncControls(provider, words, status, attempt, model::sync)
    if (model.sheet == SyncSheet.Closed) return CompositionLocalProvider(LocalSync provides sync, content = content)
    CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
        SyncPage(sync, model.sheet, store::syncNow) { selected ->
            scope.launch {
                model.sync(SyncEvent.Retry)
                val address = store.beginSignIn(selected)
                val failed = SyncEvent.Failure(words.getValue("failed"))
                try {
                    val tab = address?.let { signInTab(context, it) }
                    if (tab == null) model.sync(failed) else context.startActivity(tab)
                } catch (_: ActivityNotFoundException) {
                    model.sync(failed)
                } catch (_: SecurityException) {
                    model.sync(failed)
                }
            }
        }
    }
}

@Composable
internal fun SyncPage(sync: SyncControls, sheet: SyncSheet, now: () -> Unit, connect: (String) -> Unit) {
    val back = { sync.send(SyncEvent.Close) }
    BackHandler(onBack = back)
    val words = sync.words
    val existing = sheet.existing
    val status = sync.status
    val kind = status.field("kind")
    val working = sheet == SyncSheet.Disconnecting
    val ready = !working && status.status !in listOf("connecting", "saving", "disconnecting")
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.statusBarsPadding()) {
            PageBar(words.getValue(if (existing) "record" else "title"), back)
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(20.dp), Arrangement.spacedBy(16.dp)) {
                if (existing) Diagram(words)
                StatusCard(sync, sheet)
                if (sheet is SyncSheet.Question && status.status != "onPhone") {
                    if (sheet.prompt.ask.step == "notErased") Text(words.getValue("notErased")) else {
                        Text(words.getValue("question"))
                        Quiet(words.getValue("stays"))
                    }
                    MainButton(words.getValue("yes"), ready) { sync.send(SyncEvent.Confirm(sheet.prompt)) }
                    TextButton({ sync.send(SyncEvent.Open) }) { Text(words.getValue("cancel")) }
                } else if (status.status == "onPhone") {
                    if (!existing) {
                        Text(words.getValue("about"), style = MaterialTheme.typography.titleMedium)
                        Diagram(words)
                        Text(words.getValue("explanation"))
                    }
                    MainButton(words.getValue("connect"), sync.canStart && !working) { connect(sync.provider) }
                    if (!existing) Quiet(words.getValue("saves"))
                    Quiet(words.getValue(if (existing) "choose" else "consent"))
                } else {
                    if (!existing) {
                        Beside(words.getValue("connected"), words.getValue("provider"))
                        Beside(words.getValue("location"), words.getValue("folder"))
                        Quiet(words.getValue("privacy"))
                    }
                    if (kind == "sign-in") MainButton(words.getValue("again"), sync.canStart && !working) { connect(sync.provider) }
                    if (!existing || status.status == "problem") {
                        MainButton(words.getValue(if (existing) "retry" else "now"), ready, now)
                    }
                    if (!existing) {
                        Quiet(words.getValue("reads"))
                        TextButton({ sync.send(SyncEvent.Leave) }, enabled = ready && sync.canStart) { Text(words.getValue("disconnect")) }
                    }
                }
            }
        }
    }
}

internal fun Status.field(key: String) = ((problem as? JsonObject)?.get(key) as? JsonPrimitive)?.content

@Composable
private fun StatusCard(sync: SyncControls, sheet: SyncSheet) {
    val words = sync.words
    val existing = sheet.existing
    val status = sync.status
    val detail = sync.detail
    Column(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(6.dp)) {
        if (!existing) {
            Text(words[status.status] ?: words.getValue("problem"), style = MaterialTheme.typography.titleLarge)
            status.at?.let { Quiet(words.getValue("last") + DateUtils.getRelativeTimeSpanString(it.toLong())) }
        } else if (status.status == "connecting") Text(words.getValue("opening"))
        if (sheet == SyncSheet.DisconnectFailed) Text(words.getValue("disconnectFailed"))
        else if (sheet == SyncSheet.NothingCopied) Text(words.getValue("nothingCopied"))
        else if (sheet == SyncSheet.Unsent) Text(words.getValue("unsent"))
        else if (sheet is SyncSheet.ConnectFailed) Text(sheet.words)
        else if (sheet is SyncSheet.Refused) Text(sheet.words)
        else if (detail != null && (!existing || status.status == "problem")) Text(detail)
        if (sheet !is SyncSheet.Refused && sheet !is SyncSheet.ConnectFailed && sync.signIn is SignInState.Failed) Text(words.getValue("failed"))
    }
}

@Composable
private fun Diagram(words: Map<String, String>) {
    val ink = MaterialTheme.colorScheme.primary
    Column(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = words.getValue("picture") }, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(words.getValue("cloud"), style = MaterialTheme.typography.labelLarge)
        Canvas(Modifier.fillMaxWidth().height(110.dp)) {
            val x = size.width / 2
            val y = 18.dp.toPx()
            val stroke = 2.dp.toPx()
            for (side in listOf(-1, 1)) {
                val end = x + side * x / 2
                drawLine(ink.copy(alpha = 0.5f), Offset(x, y), Offset(end, 4 * y), stroke)
                drawCircle(ink, y * .55f, Offset(x + side * y * .65f, y * 1.4f))
                val width = if (side < 0) y else 2 * y
                drawRect(ink, Offset(end - width / 2, 4 * y), Size(width, 1.5f * y), style = Stroke(stroke))
                if (side > 0) drawLine(ink, Offset(end - 1.3f * y, 5.7f * y), Offset(end + 1.3f * y, 5.7f * y), stroke)
            }
            drawCircle(ink, y * .9f, Offset(x, y))
        }
        Row {
            for (key in listOf("phone", "website")) Text(words.getValue(key), Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge)
        }
    }
}
