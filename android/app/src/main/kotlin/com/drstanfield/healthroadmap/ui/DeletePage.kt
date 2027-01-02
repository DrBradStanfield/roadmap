package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.chat.ChatTable
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.record.CloudErase
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.EraseEvent
import com.drstanfield.healthroadmap.record.EraseOutcome
import kotlinx.serialization.json.Json

class EraseControls(val state: Erase, val words: QuestionWords, val send: (EraseEvent) -> Unit)

@Composable
fun DeletePage(erase: EraseControls, back: () -> Unit) {
    val words = erase.words.eraseWords
    val sync = LocalSync.current
    val detail = when {
        sync == null -> words.detail
        sync.earlier != null -> words.detail + sync.word(sync.earlier, "deleteEarlier")
        sync.status.status == "onPhone" -> words.detail
        else -> sync.words.getValue("deleteCloud")
    }
    val erasing = erase.state == Erase.Erasing
    var asking by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageBar(words.title, back, ready = !erasing)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp), Arrangement.spacedBy(16.dp)) {
            Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) { Text(detail, Modifier.padding(16.dp), style = MaterialTheme.typography.bodyLarge) }
            RedRow(words.confirm, !erasing, { asking = true }) {
                if (erasing) {
                    val loading = stringResource(R.string.loading)
                    CircularProgressIndicator(Modifier.size(24.dp).semantics { contentDescription = loading }, strokeWidth = 3.dp)
                }
            }
        }
    }
    if (asking) {
        SureDialog(words.confirmDetail, erase.words, { asking = false }) {
            asking = false
            erase.send(EraseEvent.Asked)
        }
    }
}

/** Opens the page above. */
@Composable
fun DeleteRow(words: QuestionWords, ready: Boolean = true, open: () -> Unit) =
    RedRow(words.eraseWords.title, ready, open, before = { Symbol(R.drawable.delete, MaterialTheme.colorScheme.error, scaled(22)) })

@Composable
private fun RedRow(words: String, ready: Boolean, tap: () -> Unit, before: @Composable () -> Unit = {}, after: @Composable () -> Unit = {}) {
    Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) {
        Row(
            Modifier.clickable(ready, role = Role.Button, onClick = tap).heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 13.dp),
            Arrangement.spacedBy(12.dp),
            Alignment.CenterVertically,
        ) {
            before()
            Text(words, Modifier.weight(1f), if (ready) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
            after()
        }
    }
}

/** What an erase asks or says, over whatever page the person is on. No page is left while it runs. */
@Composable
fun EraseOver(erase: EraseControls) {
    val close = { erase.send(EraseEvent.Closed) }
    when (val state = erase.state) {
        Erase.Idle -> Unit
        Erase.Erasing -> BackHandler {}
        is Erase.ConfirmingLocal -> SureDialog(LocalSync.current?.words?.getValue("damagedCloud") ?: erase.words.eraseWords.damaged, erase.words, close) { erase.send(EraseEvent.Confirmed) }
        is Erase.Finished -> AlertDialog(
            onDismissRequest = close,
            confirmButton = { TextButton(close) { Text(ValueWords.OK) } },
            title = { Text(erase.words.eraseWords.title) },
            text = { DialogText(erase.words.eraseWords.of(state.outcome)) },
        )
    }
}

@Composable
private fun SureDialog(detail: String, words: QuestionWords, close: () -> Unit, delete: () -> Unit) = AlertDialog(
    onDismissRequest = close,
    confirmButton = { TextButton(delete) { Text(words.eraseWords.confirm, color = MaterialTheme.colorScheme.error) } },
    dismissButton = { TextButton(close) { Text(words.entryWords.cancel) } },
    title = { Text(words.eraseWords.confirmTitle) },
    text = { DialogText(detail) },
)

@Composable
private fun pendingWords(): String {
    val assets = LocalContext.current.assets
    return remember { ChatTable(assets.open("shared-chat.json").bufferedReader().use { it.readText() }).words("chatPending") }
}

@Composable
internal fun QuestionWords.Erase.of(outcome: EraseOutcome): String = when (outcome) {
    is CloudErase -> {
        val assets = LocalContext.current.assets
        val table = LocalSync.current?.words ?: remember {
            Json.decodeFromString<Map<String, String>>(assets.open("sync-page.json").bufferedReader().use { it.readText() })
        }
        outcome.words { table.getValue(it) }
    }
    EraseOutcome.Deleted -> deleted
    EraseOutcome.ChatPending -> "$deleted ${pendingWords()}"
    EraseOutcome.BothPending -> "$notConfirmed ${pendingWords()}"
    EraseOutcome.NotConfirmed -> notConfirmed
    EraseOutcome.NotRead -> notRead
    EraseOutcome.NotSaved -> notSaved
}
