package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.chat.*

@Composable
internal fun ColumnScope.Conversation(state: ChatState, table: ChatTable, model: ChatModel, scroll: ScrollState) {
    val words = table::words
    val focus = LocalFocusManager.current
    val density = LocalDensity.current.density
    val empty = state.messages.isEmpty() && state.tail == Tail.Empty
    if (!empty && state.thread.canAsk) {
        LaunchedEffect(scroll, density) {
            var last = scroll.value
            snapshotFlow { scroll.value }.collect { value ->
                if (value != last && scroll.maxValue != Int.MAX_VALUE) {
                    val move = if (value < last) ChatFollow.Move.Up else ChatFollow.Move.Down
                    model.follow(ChatFollow.Event.Moved(move, (scroll.maxValue - value) / density.toDouble()))
                }
                last = value
            }
        }
        if (state.follow == ChatFollow.Following) LaunchedEffect(scroll) {
            snapshotFlow { scroll.maxValue to scroll.isScrollInProgress }.collect { (end, moving) ->
                if (!moving && end != Int.MAX_VALUE && model.state.value.follow == ChatFollow.Following) scroll.scrollTo(end)
            }
        }
    }
    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll), Arrangement.spacedBy(10.dp)) {
        when (state.thread) {
            is ChatThreadRead.Loading -> Text(stringResource(R.string.loading))
            is ChatThreadRead.Failed -> {
                Text(words("openFailed"), color = MaterialTheme.colorScheme.error)
                OutlinedButton(model::retry) { Text(phoneWord("common.retry")) }
                OutlinedButton(model::newChat) { Text(phoneWord("chat.newChat")) }
            }
            is ChatThreadRead.Ready -> if (empty) {
                Text(words("intro"))
                repeat(4) {
                    val question = words("starter$it")
                    FilledTonalButton({ focus.clearFocus(); model.starter(question) }, enabled = state.canAsk) { Text(question) }
                }
                Text(words("note"), style = MaterialTheme.typography.bodySmall)
            } else Transcript(state, table, model)
        }
    }
    if (!empty && state.follow == ChatFollow.Reading && state.thread.canAsk) {
        TextButton({ model.follow(ChatFollow.Event.ToLatest) }, Modifier.align(Alignment.CenterHorizontally)) {
            Text(phoneWord("chat.latest"))
        }
    }
    HorizontalDivider()
    Row(verticalAlignment = Alignment.CenterVertically) {
        WordsBox(state.draft.text, phoneWord("chat.ask"), Modifier.weight(1f),
            maxLines = if (LocalDensity.current.fontScale >= 1.5f) 2 else 5, type = model::type)
        if (state.turn.canStop) Button(model::stop) { Text(phoneWord("chat.stop")) }
        else Button({ focus.clearFocus(); model.send() }, enabled = state.canAsk && state.draft.text.isNotBlank()) {
            Text(phoneWord("chat.send"))
        }
    }
    if (state.draft.cut) Text(words("cutNotice"), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
    Text(words("doctor"), Modifier.padding(vertical = 6.dp), style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun ColumnScope.Transcript(state: ChatState, table: ChatTable, model: ChatModel) {
    val words = table::words
    for (message in state.messages) {
        Bubble(message.content, message.role == "user", table, state.sources[message.id].orEmpty())
        if (message.id in state.unsaved) Text(words("unsaved"), style = MaterialTheme.typography.bodySmall)
    }
    for (banner in state.edits.banners) EditBanner(banner, table, !state.busy, model::edit)
    val tail = state.tail
    val pair = when (tail) {
        Tail.Empty -> return
        is Tail.Pending -> tail.pair
        is Tail.Failed -> tail.pair
    }
    Bubble(pair.question, true, table, emptyList())
    Bubble(pair.answer, false, table, pair.sources)
    val announce = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
    if (tail is Tail.Pending) {
        val status = when (val event = tail.status) {
            is ChatReply.Status -> event.text + "…"
            is ChatReply.Text -> phoneWord("chat.answering")
            else -> phoneWord("chat.thinking")
        }
        Text(status, announce)
    } else if (tail is Tail.Failed) {
        val reason = when (val failure = tail.reason) {
            ChatReply.CutOff -> words("cut")
            is ChatReply.Failed -> failure.error ?: words("failed")
            else -> words("failed")
        }
        Text(reason, announce, color = MaterialTheme.colorScheme.error)
        OutlinedButton(model::retry) { Text(phoneWord("common.retry")) }
    }
}

@Composable
internal fun EditBanner(banner: Banner, table: ChatTable, enabled: Boolean, send: (EditEvent) -> Unit) {
    val words = table::words
    Card(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        Column(Modifier.padding(12.dp), Arrangement.spacedBy(6.dp)) {
            when (banner) {
                is Banner.Updated -> Text(words("updated"))
                is Banner.Review -> Text(words("review"))
                is Banner.Problem -> Text(banner.words, color = MaterialTheme.colorScheme.error)
                is Banner.Missing -> Text(words(banner.key), color = MaterialTheme.colorScheme.error)
            }
            for (line in banner.lines) {
                Text(line.text)
                line.replaces?.let { Text("${words("replaces")} $it", style = MaterialTheme.typography.bodySmall) }
            }
            if (banner is Banner.Updated && banner.edit == null) Text(words("noUndo"))
            if (banner is Banner.Review) banner.part.refusal?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (banner.edit != null) Button({ send(Apply(banner)) }, Modifier.spokenAction(pageWords().undoHint.takeIf { banner is Banner.Updated }), enabled = enabled) {
                Text(if (banner is Banner.Updated) words("undo") else phoneWord("common.save"))
            }
            TextButton({ send(Dismiss(banner)) }, enabled = enabled) {
                Text(if (banner is Banner.Review && banner.edit != null) words("notNow") else phoneWord("common.close"))
            }
        }
    }
}

@Composable
private fun ColumnScope.Bubble(text: String, user: Boolean, table: ChatTable, sources: List<String>) {
    val colors = MaterialTheme.colorScheme
    val address = LocalUriHandler.current
    val shown = remember(text, user, colors, address) {
        if (user) AnnotatedString(text) else buildAnnotatedString {
            val styles = TextLinkStyles(SpanStyle(color = colors.primary, textDecoration = TextDecoration.Underline))
            table.answer(text) { run, url ->
                if (url == null) appendRun(run) else withLink(LinkAnnotation.Url(url, styles) { runCatching { address.openUri(url) } }) { appendRun(run) }
            }
        }
    }
    if (text.isNotEmpty()) Surface(Modifier.align(if (user) Alignment.End else Alignment.Start),
        shape = MaterialTheme.shapes.medium, color = if (user) colors.primaryContainer else colors.surfaceVariant) {
        SelectionContainer { Text(shown, Modifier.padding(12.dp)) }
    }
    if (sources.isNotEmpty()) {
        Text(phoneWord("chat.sources"), style = MaterialTheme.typography.labelMedium)
        for (title in sources) Text(title, style = MaterialTheme.typography.bodySmall)
    }
}
