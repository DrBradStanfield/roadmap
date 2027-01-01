package com.drstanfield.healthroadmap

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.content.FileProvider
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.record.Original
import com.drstanfield.healthroadmap.record.OriginalTable
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.transition
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.serialization.json.Json

class OriginalProvider : FileProvider() {
    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw java.io.FileNotFoundException()
        return runCatching { super.openFile(uri, mode) }.getOrNull() ?: throw java.io.FileNotFoundException()
    }

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
}

internal val LocalOriginals = staticCompositionLocalOf<RecordStore?> { null }

internal fun viewOriginal(context: Context, file: File): Intent {
    val uri = FileProvider.getUriForFile(context, context.packageName + ".original", file)
    return Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, context.contentResolver.getType(uri))
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}

@Composable
internal fun OriginalViewer(document: ShelfDocument) {
    val store = LocalOriginals.current ?: return
    val original = document.original ?: return
    val context = LocalContext.current
    val table = remember { context.assets.open("originals.json").bufferedReader().use { Json.decodeFromString<OriginalTable>(it.readText()) } }
    val record = (store.state.collectAsState().value as? StoreState.Open)?.record ?: return
    val shelf = record.health.screen.myData.documents ?: return
    if (document !in shelf.scans && document !in shelf.others) return
    key(document, record.session, record.seen.erase, record.seen.epoch, store.eraser.generation.collectAsState().value) {
        PreviewButton(original.previewName, table.words, store.previews) { store.preview(document, table.folders, it) }
    }
}

internal fun shareOriginal(context: Context, file: File): Intent {
    val view = viewOriginal(context, file)
    val uri = checkNotNull(view.data)
    return Intent(Intent.ACTION_SEND).apply {
        type = view.type
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(null, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}

@Composable
internal fun PreviewButton(
    name: String?, words: Map<String, String>, previews: MutableSet<() -> Original>, fetch: suspend (File) -> Original,
) {
    val context = LocalContext.current
    var state by remember { mutableStateOf<Original>(Original.Idle) }
    fun send(next: Original) { state = transition(state, next) }

    val viewer = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { send(Original.Done) }
    val copies = remember { File(context.cacheDir, "originals") }
    // Some viewers pass the file to another screen and return at once, so a return leaves the copy.
    DisposableEffect(Unit) { onDispose { copies.deleteRecursively() } }
    Button({ send(Original.Loading) }, enabled = state != Original.Loading && state !is Original.Showing) {
        Text(if (state == Original.Loading) stringResource(R.string.loading) else words.getValue("open"))
    }
    (state as? Original.Problem)?.let { Text(words.getValue(it.key)) }
    if (state != Original.Loading && state !is Original.Showing) return
    val showing = state as? Original.Showing
    if (showing != null && showing.file.internalPreview()) {
        OriginalPage(showing.file, words.getValue("share"), { send(Original.Done) }, { send(Original.Problem.Failed) })
    }
    LaunchedEffect(Unit) {
        val extension = name?.substringAfterLast('.', "")?.lowercase()
        if (extension.isNullOrEmpty() || !extension.all { it.isLetterOrDigit() }) {
            send(Original.Problem.NoViewer)
            return@LaunchedEffect
        }
        copies.deleteRecursively()
        val folder = File(copies, UUID.randomUUID().toString())
        val copy = File(folder, "document.$extension")
        // The download can outlive this page. Keep its state visible to a swap until it finishes.
        val preview = { state }
        previews.add(preview)
        try {
            val result = withContext(NonCancellable) { fetch(copy) }
            ensureActive()
            send(result)
            if (result is Original.Showing) {
                if (copy.internalPreview()) awaitCancellation()
                runCatching { viewer.launch(viewOriginal(context, copy)) }.onFailure {
                    send(if (it is ActivityNotFoundException) Original.Problem.NoViewer else Original.Problem.Failed)
                }
                if (state is Original.Showing) awaitCancellation()
            }
        } finally {
            previews.remove(preview)
            if (copy.internalPreview() || state !is Original.Showing && state != Original.Done) folder.deleteRecursively()
        }
    }
}
