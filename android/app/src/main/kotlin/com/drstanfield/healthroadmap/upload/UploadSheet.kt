package com.drstanfield.healthroadmap.upload

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.ui.BottomSheet
import kotlinx.serialization.json.*

internal val LocalUploads = staticCompositionLocalOf<UploadEntry?> { null }

@Composable
internal fun UploadButton(topic: String) {
    val entry = LocalUploads.current ?: return
    if (topic in entry.topics) TextButton(entry::open) { Text(entry.word("label")) }
}

@Composable
internal fun UploadSheet(entry: UploadEntry) {
    val door = entry.door
    if (door == Door.Outside) return
    key(entry.key) { Visit(entry, door) }
}

@Composable
private fun Visit(entry: UploadEntry, door: Door) {
    val visit = entry.key
    fun picked(read: UploadCache.(Door.Picking) -> List<HeldFile>) {
        val pick = entry.door as? Door.Picking ?: return
        if (entry.key === visit) entry.picked(pick) { read(pick) }
    }
    val files = rememberLauncherForActivityResult(UploadPicks.documents) { uris ->
        picked { readAll(uris) { document(it) } }
    }
    val photos = rememberLauncherForActivityResult(UploadPicks.photos) { uris ->
        picked { readAll(uris) { photo(it) } }
    }
    val camera = rememberLauncherForActivityResult(UploadPicks.camera) { taken ->
        picked { listOfNotNull(it.shot?.result(taken)) }
    }
    val runner = (door as? Door.Review)?.runner
    val upload = runner?.state?.collectAsState()?.value
    val shown = upload as? Upload.Running
    val busy = shown?.view?.closeEnabled == false || upload is Upload.Claimed
    fun close() {
        val current = runner?.state?.value
        if (current !is Upload.Claimed && (current as? Upload.Running)?.view?.closeEnabled != false) entry.close()
    }
    BottomSheet(busy, ::close) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            TextButton(::close, enabled = !busy) { Text(entry.word("close")) }
            if (door is Door.Review && runner != null && shown != null && shown.view.phase != "consent") {
                UploadReview(shown.view, door.controls, entry.word("close"), runner::choose, runner::stop,
                    { runner.retry("all") }, { runner.save(shown, it) }, entry::close,
                    shown.bodies, entry.word("unsupportedReview"))
            } else Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
                when {
                    door == Door.Consent || shown?.view?.phase == "consent" -> {
                        ConsentPage(entry.words) { runner?.agree() ?: entry.consent(true) }
                    }
                    door == Door.Sources -> {
                        Text(entry.word("sources"), style = MaterialTheme.typography.titleLarge)
                        Button({ entry.pick(false) { files.launch(UploadPicks.types(it.cache.rules)) } }) { Text(entry.word("files")) }
                        Button({ entry.pick(false) { photos.launch(UploadPicks.images) } }) { Text(entry.word("photos")) }
                        Button({ entry.pick(true) { checkNotNull(it.shot).launch(camera) } }) { Text(entry.word("scan")) }
                        TextButton({ entry.consent(false) }) { Text(entry.word("withdraw")) }
                    }
                    door == Door.Failed || upload == Upload.Closed -> {
                        Text(entry.word("failure"))
                        Button({ entry.close(); entry.open() }) { Text(entry.word("again")) }
                    }
                    else -> CircularProgressIndicator()
                }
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

private fun <T> UploadCache.readAll(items: List<T>, read: (T) -> HeldFile): List<HeldFile> {
    check(items.size <= checkNotNull(rules.limits.filesPerPick))
    var left = rules.limits.folderBytes
    return items.map {
        check(!Thread.currentThread().isInterrupted)
        val file = read(it)
        left -= file.length
        check(left >= 0)
        file
    }
}
