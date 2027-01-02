package com.drstanfield.healthroadmap.upload

import com.drstanfield.healthroadmap.ui.UploadExplanation
import com.drstanfield.healthroadmap.ui.pageWords
import com.drstanfield.healthroadmap.ui.spokenAction
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.ui.BottomSheet
import com.drstanfield.healthroadmap.ui.LocalSync
import kotlinx.serialization.json.*

internal val LocalUploads = staticCompositionLocalOf<UploadEntry?> { null }

@Composable
internal fun UploadButton(topic: String) {
    val entry = LocalUploads.current ?: return
    if (topic in entry.topics) TextButton(entry::open, Modifier.spokenAction(pageWords().uploadHint), enabled = entry.ready(LocalSync.current?.status)) { Text(entry.word("label")) }
}

@Composable
internal fun UploadSheet(entry: UploadEntry) {
    val door = entry.door
    if (door == Door.Outside || door == Door.Question) return
    key(entry.key) { Visit(entry, door) }
}

@Composable
private fun Visit(entry: UploadEntry, door: Door) {
    val visit = entry.key
    fun picked(read: UploadCache.(android.os.CancellationSignal) -> List<HeldFile>) {
        val pick = entry.door as? Door.Picking ?: return
        if (entry.key === visit) entry.picked(pick, read)
    }
    val files = rememberLauncherForActivityResult(UploadPicks.documents) { uris ->
        picked { signal -> readAll(uris) { document(it, signal) } }
    }
    val photos = rememberLauncherForActivityResult(UploadPicks.photos) { uris ->
        picked { readAll(uris) { photo(it) } }
    }
    val camera = rememberLauncherForActivityResult(UploadPicks.camera) { taken ->
        val from = entry.door as? Door.Camera
        if (from != null && entry.key === visit) entry.taken(from, taken)
    }
    val folder = rememberLauncherForActivityResult(UploadPicks.folder) { tree ->
        val from = entry.door as? Door.Picking
        if (from != null && entry.key === visit) {
            if (tree == null) entry.close() else entry.folder(from, tree)
        }
    }
    val runner = (door as? Door.Review)?.runner
    val upload = runner?.state?.collectAsState()?.value
    val shown = upload as? Upload.Running
    val busy = door.busy(upload)
    fun close() {
        if (!entry.door.busy(runner?.state?.value)) entry.dismiss()
    }
    if (door is Door.Discard) {
        AlertDialog(entry::keep, title = { Text(entry.word("discardPages")) },
            confirmButton = { TextButton(entry::close) { Text(entry.word("discard")) } },
            dismissButton = { TextButton(entry::keep) { Text(entry.word("keep")) } })
        return
    }
    BottomSheet(busy, ::close) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            UploadHeader(entry::word, door, upload, ::close, entry::withdraw)
            if (door is Door.Review && runner != null && shown != null && shown.view.phase != "consent") {
                UploadReview(shown.view, door.controls, entry.word("close"), runner::choose, runner::stop,
                    { runner.retry("all") }, { runner.save(shown, it) }, entry::close,
                    shown.bodies, entry.word("unsupportedReview"))
            } else Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
                when {
                    door == Door.Consent || shown?.view?.phase == "consent" -> {
                        ConsentPage(entry.words) { runner?.agree() ?: entry.agree() }
                    }
                    door == Door.Sources -> {
                        entry.inbox?.view?.picker?.let { Text(it) }
                        UploadSources(entry::word,
                            { entry.pick { files.launch(UploadPicks.types(it.cache.rules)) } },
                            { entry.pick { folder.launch(null) } },
                            { entry.pick { photos.launch(UploadPicks.images) } },
                            { entry.camera(camera) })
                    }
                    door is Door.Pages -> {
                        Text(entry.word("pageCount").replace("{count}", door.pages.size.toString()))
                        door.message?.let { Text(entry.word(it)) }
                        if (door.pages.size > 1) TextButton({ entry.removeLast(door) }) { Text(entry.word("removeLast")) }
                        if (!door.more) Text(entry.word("pageLimit"))
                        Button({ entry.camera(camera) }, enabled = door.more) { Text(entry.word("another")) }
                        Button({ entry.done(door) }) { Text(entry.word("done")) }
                    }
                    door == Door.Changed -> Text(SharedWords.CHANGED)
                    upload == Upload.NotConfirmed -> Text(SharedWords.NOT_CONFIRMED)
                    door == Door.StillSharing -> Text(entry.word("withdrawFailed"))
                    door is Door.Problem || door == Door.Failed || upload == Upload.Closed -> {
                        Text(entry.word((door as? Door.Problem)?.key ?: "failure"))
                        Button({ entry.close(); entry.open() }) { Text(entry.word("again")) }
                    }
                    else -> CircularProgressIndicator()
                }
            }
        }
    }
}

@Composable
internal fun UploadSources(word: (String) -> String, files: () -> Unit, folder: () -> Unit, photos: () -> Unit, scan: () -> Unit) {
    UploadExplanation(word("reportCaption"), word("recordCaption"), listOf(word("chip1"), word("chip2"), word("chip3")))
    Text(word("aboutUpload"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(word("sources"), style = MaterialTheme.typography.titleLarge)
    for ((key, pick) in listOf("files" to files, "folder" to folder, "photos" to photos, "scan" to scan)) {
        TextButton(pick, Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth()) {
                Text(word(key), style = MaterialTheme.typography.titleMedium)
                if (key != "folder") Text(word(key + "Detail"), style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

internal sealed interface SharingMenu {
    data object Open : SharingMenu
    data object Closed : SharingMenu

    enum class Event { Tap, Dismiss }

    fun transition(event: Event): SharingMenu = when (event) {
        Event.Tap -> if (this == Closed) Open else Closed
        Event.Dismiss -> Closed
    }
}

@Composable
internal fun UploadHeader(word: (String) -> String, door: Door, upload: Upload?, close: () -> Unit, withdraw: () -> Unit) {
    val busy = door.busy(upload)
    var menu by remember { mutableStateOf<SharingMenu>(SharingMenu.Closed) }
    fun dismiss() { menu = menu.transition(SharingMenu.Event.Dismiss) }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(close, enabled = !busy) { Text(word("close")) }
        Box {
            TextButton({ menu = menu.transition(SharingMenu.Event.Tap) }) { Text(word("menu")) }
            DropdownMenu(expanded = menu == SharingMenu.Open, onDismissRequest = ::dismiss) {
                DropdownMenuItem(text = { Text(word("withdraw")) }, enabled = !busy, onClick = {
                    dismiss()
                    withdraw()
                })
            }
        }
    }
}

@Composable
internal fun ConsentPage(words: JsonObject, agree: () -> Unit) {
    Text(words.getValue("title").jsonPrimitive.content, style = MaterialTheme.typography.titleLarge)
    words.getValue("paragraphs").jsonArray.forEach { Text(it.jsonPrimitive.content.replace("**", "")) }
    Button(agree) { Text(words.getValue("agree").jsonPrimitive.content) }
}

internal fun <T> UploadCache.readAll(items: List<T>, overflow: String = "selectionTooLarge", read: (T) -> HeldFile): List<HeldFile> {
    check(items.size <= checkNotNull(rules.limits.filesPerPick))
    var left = rules.limits.folderBytes
    return items.map {
        check(!Thread.currentThread().isInterrupted)
        val file = try {
            read(it)
        } catch (failure: ReadFailure) {
            if (Thread.currentThread().isInterrupted) throw failure
            HeldFile("", "", java.io.File(root.child(), "source"), false)
        }
        left -= file.file.length()
        if (left < 0) throw ReadFailure(overflow)
        file
    }
}
