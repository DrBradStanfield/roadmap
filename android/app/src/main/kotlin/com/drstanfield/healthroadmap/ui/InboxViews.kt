package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.InboxConsent
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.Inbox
import com.drstanfield.healthroadmap.record.InboxQuestion
import com.drstanfield.healthroadmap.record.ReviewPresentation
import com.drstanfield.healthroadmap.upload.*

internal val LocalInbox = staticCompositionLocalOf<UploadEntry?> { null }

@Composable
internal fun InboxSection() {
    val inbox = LocalInbox.current?.inbox ?: return
    val view = inbox.view ?: return
    val setting = view.settings
    Column {
        Row(Modifier.fillMaxWidth()) {
            Text(setting.label, Modifier.weight(1f))
            if (inbox.busy) CircularProgressIndicator()
            Switch(setting.checked, { inbox.run(if (it) "open" else "off") },
                enabled = !inbox.busy || setting.checked,
                modifier = Modifier.semantics { contentDescription = setting.label })
        }
        view.message?.let { Quiet(it) }
    }
}

@Composable
internal fun InboxNotice() {
    val entry = LocalInbox.current ?: return
    val inbox = entry.inbox ?: return
    val line = entry.inboxLine ?: return
    val command = line.command
    Column(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        if (command == null || line.label != null) Text(line.text)
        if (command != null) TextButton({ inbox.run(command) }, enabled = !inbox.busy) {
            Text(line.label ?: line.text)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun InboxSheets(entry: UploadEntry, quiet: Boolean, settings: Boolean) {
    val inbox = entry.inbox ?: return
    val view = inbox.view
    val review = inbox.review
    val clear = quiet && entry.door == Door.Outside && !WindowInsets.isImeVisible
    val focused = LocalWindowInfo.current.isWindowFocused
    val still = clear && focused && review == null
    val answering = inbox.question is InboxQuestion.Answering
    val consent = view?.consent?.takeIf { view.ask && view.settings.checked != settings }
    LaunchedEffect(still, view, inbox.busy, consent, answering) {
        if (view == null || still) entry.inboxLine = view?.line
        if (consent == null) entry.question(false)
        else if (still && !answering && !inbox.busy && (settings || inbox.claimQuestion())) entry.question(true)
    }
    if (review != null) key(review) {
        when (review.presentation) {
            ReviewPresentation.Prepared -> LaunchedEffect(review, clear, settings, focused) {
                if (clear && !settings && !focused) return@LaunchedEffect
                review.present(clear && !settings)
                if (review.presentation == ReviewPresentation.Closed) inbox.finish(review, Inbox.Ending.closed)
            }
            ReviewPresentation.Shown -> ReviewSheet(entry, inbox, review)
            ReviewPresentation.Closed -> Unit
        }
    }
    if (consent != null && entry.door == Door.Question) InboxCard(consent, inbox.busy) {
        if (entry.door == Door.Question) {
            inbox.run(if (it) "enable" else "off")
            entry.question(false)
        }
    }
}

@Composable
private fun InboxCard(consent: InboxConsent, busy: Boolean, answer: (Boolean) -> Unit) {
    BottomSheet(false, { answer(false) }) {
        Column(Modifier.padding(24.dp).verticalScroll(rememberScrollState()), Arrangement.spacedBy(16.dp)) {
            Text(consent.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            for (text in consent.paragraphs) Text(text)
            Button({ answer(true) }, Modifier.fillMaxWidth(), enabled = !busy) { Text(consent.accept) }
            TextButton({ answer(false) }, Modifier.fillMaxWidth()) { Text(consent.cancel) }
        }
    }
}

@Composable
private fun ReviewSheet(entry: UploadEntry, inbox: Inbox, review: Inbox.Review) {
    val door = review.door
    val runner = door.runner
    val upload by runner.state.collectAsState()
    val shown = (upload as? Upload.Claimed)?.shown ?: upload as? Upload.Running
    val page = shown?.view?.let {
        if (upload is Upload.Claimed) it.copy(editable = false, closeEnabled = false, save = it.save.copy(enabled = false)) else it
    }
    fun close() = inbox.finish(review, Inbox.Ending.closed)
    BottomSheet(door.busy(upload), ::close) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            TextButton(::close, enabled = !door.busy(upload)) { Text(entry.word("close")) }
            when {
                shown != null && page != null -> UploadReview(page, door.controls, entry.word("close"), runner::choose,
                    runner::stop, { runner.retry("all") }, { runner.save(shown, it) }, ::close,
                    shown.bodies, entry.word("unsupportedReview"), review.decline) {
                        inbox.finish(review, Inbox.Ending.declined)
                    }
                upload == Upload.NotConfirmed -> Text(SharedWords.NOT_CONFIRMED)
                upload == Upload.Closed -> Text(entry.reviewFailure)
                else -> CircularProgressIndicator()
            }
        }
    }
}
