package com.drstanfield.healthroadmap.ui

import android.content.ActivityNotFoundException
import android.text.format.DateUtils
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.lifecycle.Lifecycle
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.bridge.CloudStep.Status
import com.drstanfield.healthroadmap.cloud.SignInFailure
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.cloud.signInTab
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.record.Disconnect
import com.drstanfield.healthroadmap.record.Erase
import kotlinx.coroutines.CoroutineStart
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
    sealed interface Working : SyncSheet
    data object Disconnecting : Working
    data object LeavingRecovery : Working
    data class RecoveryQuestion(val prompt: Disconnect.Question) : SyncSheet
    data class RecoveryFailed(val result: Disconnect) : SyncSheet
    data object DisconnectFailed : SyncSheet
    data class NothingCopied(val provider: String) : SyncSheet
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
    data class Answer(val provider: String, val result: Disconnect) : SyncEvent
    data class Failure(val words: String) : SyncEvent
}

private val SyncSheet.existing get() = this == SyncSheet.Connect || this is SyncSheet.ConnectFailed ||
    this is SyncSheet.RecoveryQuestion || this is SyncSheet.RecoveryFailed || this == SyncSheet.LeavingRecovery

internal fun transition(state: SyncSheet, event: SyncEvent): SyncSheet = when (event) {
    SyncEvent.Open -> SyncSheet.Page
    SyncEvent.Existing -> SyncSheet.Connect
    SyncEvent.Close -> if (state is SyncSheet.Working) state else SyncSheet.Closed
    SyncEvent.Leave -> when (state) {
        SyncSheet.Connect, is SyncSheet.ConnectFailed, is SyncSheet.RecoveryFailed -> SyncSheet.LeavingRecovery
        SyncSheet.Page, SyncSheet.Unsent, SyncSheet.DisconnectFailed, is SyncSheet.NothingCopied, is SyncSheet.Refused -> SyncSheet.Disconnecting
        else -> state
    }
    is SyncEvent.Confirm -> when {
        state is SyncSheet.Question && state.prompt === event.prompt -> SyncSheet.Disconnecting
        state is SyncSheet.RecoveryQuestion && state.prompt === event.prompt -> SyncSheet.LeavingRecovery
        else -> state
    }
    is SyncEvent.Answer -> when (state) {
        SyncSheet.LeavingRecovery -> when (val result = event.result) {
            is Disconnect.Question -> SyncSheet.RecoveryQuestion(result)
            Disconnect.Done, Disconnect.NothingCopied -> SyncSheet.Closed
            else -> SyncSheet.RecoveryFailed(result)
        }
        SyncSheet.Disconnecting -> when (val result = event.result) {
            is Disconnect.Question -> SyncSheet.Question(result)
            Disconnect.Done -> SyncSheet.Page
            Disconnect.NothingCopied -> SyncSheet.NothingCopied(event.provider)
            Disconnect.Unsent -> SyncSheet.Unsent
            Disconnect.Failed, is Disconnect.Protected -> SyncSheet.DisconnectFailed
        }
        else -> state
    }
    SyncEvent.Retry -> when (state) {
        is SyncSheet.ConnectFailed, is SyncSheet.RecoveryFailed -> SyncSheet.Connect
        is SyncSheet.Refused -> SyncSheet.Page
        else -> state
    }
    SyncEvent.Opened -> if (state.existing) SyncSheet.Closed else state
    is SyncEvent.Failure -> if (state.existing) SyncSheet.ConnectFailed(event.words) else SyncSheet.Refused(event.words)
}

internal class SyncControls(
    val provider: String,
    private val table: Map<String, String>,
    val status: Status,
    val signIn: SignInState,
    choices: List<String> = listOf(provider),
    val hint: String? = null,
    val earlier: String? = null,
    unavailable: String? = null,
    val send: (SyncEvent) -> Unit,
) {
    val choices = choices.filterNot { it == unavailable }
    val canOffer get() = status.status != "onPhone" || choices.isNotEmpty()

    fun word(id: String, key: String) = table["$id.$key"] ?: table.getValue(key)

    val words = table.mapValues { (key, _) ->
        val variant = if (key == "consent" && BuildConfig.UPLOADS_ENABLED) "consentUploads" else key
        val common = if (this.choices.size > 1 && status.status == "onPhone") table["both.$variant"] else null
        common ?: word(provider, key)
    }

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
    val canStart get() = when (signIn) {
        SignInState.None, SignInState.Away, is SignInState.Launched, is SignInState.Failed -> true
        else -> false
    }
}

internal val LocalSync = compositionLocalOf<SyncControls?> { null }

@Composable
internal fun SyncButton(ready: Boolean = true, existing: Boolean = false) {
    val sync = LocalSync.current?.takeIf { it.canOffer } ?: return
    TextButton({ sync.send(if (existing) SyncEvent.Existing else SyncEvent.Open) }, enabled = ready) {
        Text(sync.words.getValue(if (existing) "existing" else "title"))
    }
}

@Composable
internal fun SyncHost(model: RecordModel, first: FirstRun, content: @Composable () -> Unit) {
    val store = model.store
    val signIns = store.signIns ?: return content()
    val page = store.syncPage ?: return content()
    val snapshot by page.collectAsState(store.latestSync)
    val attempts = signIns.mapValues { it.value.collectAsState().value }
    val drive = store.drive
    val activity = LocalActivity.current as? ComponentActivity
    fun send(event: SyncEvent) {
        val before = model.sheet
        model.sync(event)
        if (before != SyncSheet.Closed && model.sheet == SyncSheet.Closed) {
            if (activity?.lifecycle?.currentState == Lifecycle.State.RESUMED) store.dismissDrive()
            else drive?.hidden()
        }
    }
    if (drive != null) {
        val google = attempts.getValue(drive.provider)
        if (model.sheet != SyncSheet.Closed || google is SignInState.Launched) DriveConsent(drive, google, store::consentReturned)
    }
    val lifecycle = activity?.lifecycle?.currentStateFlow?.collectAsState()?.value
    val unavailable = remember(drive, lifecycle) { drive?.takeUnless { it.available() }?.provider }
    val provider = snapshot?.provider ?: attempts.entries.firstOrNull { it.key != unavailable && it.value != SignInState.None }?.key
        ?: signIns.keys.firstOrNull { it != unavailable } ?: signIns.keys.first()
    val state = attempts.getValue(provider)
    val attempt = if (provider == drive?.provider && state == SignInState.Failed(SignInFailure.DECLINED)) SignInState.None else state
    val context = LocalContext.current
    val words = remember { Json.decodeFromString<Map<String, String>>(context.assets.open("sync-page.json").bufferedReader().use { it.readText() }) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(store) { store.connectionRefused.collect { model.sync(SyncEvent.Failure(it)) } }
    LaunchedEffect(attempt) {
        if (attempt is SignInState.Failed && model.sheet == SyncSheet.Closed) {
            model.sync(if (first is FirstRun.Welcome) SyncEvent.Existing else SyncEvent.Open)
        }
    }
    LaunchedEffect(first) { if (first == FirstRun.Done || first is FirstRun.Asking || first == FirstRun.Failed) send(SyncEvent.Opened) }
    val status = snapshot?.answer ?: return content()
    val sync = SyncControls(provider, words, status, attempt, signIns.keys.toList(), snapshot?.hint, snapshot?.earlier, unavailable, ::send)
    val sheet = model.sheet
    if (sheet == SyncSheet.Closed || (!sync.canOffer && sheet !is SyncSheet.NothingCopied && sheet != SyncSheet.Disconnecting)) {
        if (sheet != SyncSheet.Closed) LaunchedEffect(sheet) { send(SyncEvent.Close) }
        return CompositionLocalProvider(LocalSync provides sync, content = content)
    }
    CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
        SyncPage(sync, sheet, store::syncNow, store.eraser.state.collectAsState().value) { selected ->
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                model.sync(SyncEvent.Retry)
                val address = store.beginSignIn(selected, sync.signIn)
                if (selected == drive?.provider) return@launch
                val failed = SyncEvent.Failure(sync.word(selected, "failed"))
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
internal fun SyncPage(sync: SyncControls, sheet: SyncSheet, now: () -> Unit, erase: Erase = Erase.Idle, connect: (String) -> Unit) {
    val back = { sync.send(SyncEvent.Close) }
    BackHandler(onBack = back)
    val words = sync.words
    val existing = sheet.existing
    val status = sync.status
    val kind = status.field("kind")
    val working = sheet is SyncSheet.Working
    val prompt = when (sheet) {
        is SyncSheet.Question -> sheet.prompt
        is SyncSheet.RecoveryQuestion -> sheet.prompt
        else -> null
    }
    val canLeave = !working && status.status != "disconnecting" && erase != Erase.Erasing && sync.signIn !is SignInState.Exchanging
    val ready = !working && status.status !in listOf("connecting", "saving", "disconnecting")
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.statusBarsPadding()) {
            PageBar(words.getValue(if (existing) "record" else "title"), back)
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(20.dp), Arrangement.spacedBy(16.dp)) body@{
                if (existing) Diagram(words)
                StatusCard(sync, sheet)
                if (!sync.canOffer) return@body
                if (prompt != null && status.status != "onPhone") {
                    if (prompt.ask.step == "notErased") Text(words.getValue("notErased")) else {
                        Text(words.getValue("question"))
                        if (!existing) Quiet(words.getValue("stays"))
                    }
                    MainButton(words.getValue("yes"), canLeave) { sync.send(SyncEvent.Confirm(prompt)) }
                    TextButton({ sync.send(if (existing) SyncEvent.Existing else SyncEvent.Open) }) { Text(words.getValue("cancel")) }
                } else if (status.status == "onPhone") {
                    if (!existing) {
                        Text(words.getValue("about"), style = MaterialTheme.typography.titleMedium)
                        Diagram(words)
                        Text(words.getValue("explanation"))
                    }
                    for (choice in sync.choices) {
                        MainButton(sync.word(choice, "connect"), sync.canStart && !working) { connect(choice) }
                        if (!existing) Quiet(sync.word(choice, "saves"))
                    }
                    Quiet(words.getValue(if (existing) "choose" else "consent"))
                } else {
                    if (!existing) {
                        Beside(words.getValue("connected"), sync.hint ?: words.getValue("provider"))
                        Beside(words.getValue("location"), words.getValue("folder"))
                        Quiet(words.getValue("privacy"))
                    }
                    if (kind == "sign-in" && sync.provider in sync.choices) MainButton(words.getValue("again"), sync.canStart && !working) { connect(sync.provider) }
                    if (!existing || status.status == "problem") {
                        MainButton(words.getValue(if (existing) "retry" else "now"), ready, now)
                        if (!existing) Quiet(words.getValue("reads"))
                        TextButton({ sync.send(SyncEvent.Leave) }, enabled = canLeave) { Text(words.getValue("disconnect")) }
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
    // No record is on the phone yet, so the unreachable words, which promise one, would be untrue.
    val detail = sync.detail.let { if (existing && it == words["unreachable"]) words["failed"] else it }
    Column(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, Arrangement.spacedBy(6.dp)) {
        if (!existing) {
            Text(words[status.status] ?: words.getValue("problem"), style = MaterialTheme.typography.titleLarge)
            status.at?.let { Quiet(words.getValue("last") + DateUtils.getRelativeTimeSpanString(it.toLong())) }
        } else if (status.status == "connecting") Text(words.getValue("opening"))
        if (sync.choices.size > 1 && !sync.canStart) {
            CircularProgressIndicator(Modifier.semantics { contentDescription = words.getValue("signingIn") })
        }
        if (sheet is SyncSheet.RecoveryFailed) Text(when (val result = sheet.result) {
            is Disconnect.Protected -> result.closed.words
            Disconnect.Unsent -> words.getValue("unsent")
            else -> words.getValue("disconnectFailed")
        })
        else if (sheet == SyncSheet.DisconnectFailed) Text(words.getValue("disconnectFailed"))
        else if (sheet is SyncSheet.NothingCopied) Text(sync.word(sheet.provider, "nothingCopied"))
        else if (sheet == SyncSheet.Unsent) Text(words.getValue("unsent"))
        else if (sheet is SyncSheet.ConnectFailed) Text(sheet.words)
        else if (sheet is SyncSheet.Refused) Text(sheet.words)
        else if (detail != null && (!existing || status.status == "problem")) Text(detail)
        if (sheet !is SyncSheet.Refused && sheet !is SyncSheet.ConnectFailed && sync.signIn is SignInState.Failed && detail != words["failed"]) Text(words.getValue("failed"))
    }
}

@Composable
private fun Diagram(words: Map<String, String>) {
    val ink = MaterialTheme.colorScheme.primary
    Column(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = words.getValue("picture") }, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(words.getValue("cloud"), style = MaterialTheme.typography.labelLarge)
        Explanation(140.dp, 2400, .35f / 2.4f) { time ->
            val x = size.width / 2
            val y = 23.dp.toPx()
            val stroke = 2.dp.toPx()
            for (side in listOf(-1, 1)) {
                val end = x + side * x / 2
                val cloud = x + side * y * 1.3f
                val path = Path().apply {
                    moveTo(end, 4 * y)
                    quadraticTo(end, y, cloud, y)
                }
                val dash = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 5.dp.toPx()))
                drawPath(path, ink.copy(.35f), style = Stroke(stroke, pathEffect = dash))
                repeat(4) {
                    val t = bead(time, it)
                    val point = Offset(end + (cloud - end) * t * t, y + 3 * y * (1 - t) * (1 - t))
                    drawCircle(ink.copy(minOf(1f, t * 6, (1 - t) * 6)), 4.5.dp.toPx(), point)
                }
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
