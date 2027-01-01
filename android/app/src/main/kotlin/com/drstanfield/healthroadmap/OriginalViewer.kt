package com.drstanfield.healthroadmap

import android.content.ActivityNotFoundException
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
import com.drstanfield.healthroadmap.record.transition
import com.drstanfield.healthroadmap.upload.LocalUploads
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
    var state by remember(document) { mutableStateOf<Original>(Original.Idle) }
    fun send(next: Original) { state = transition(state, next) }

    val viewer = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { send(Original.Done) }
    val copies = remember { File(context.cacheDir, "originals") }
    // Some viewers pass the file to another screen and return at once, so a return leaves the copy.
    DisposableEffect(document) { onDispose { copies.deleteRecursively() } }
    Button({ send(Original.Loading) }, enabled = state != Original.Loading && state !is Original.Showing) {
        Text(if (state == Original.Loading) stringResource(R.string.loading) else table.words.getValue("open"))
    }
    (state as? Original.Problem)?.let { problem ->
        Text(table.words.getValue(problem.key))
        val entry = LocalUploads.current
        if (entry != null && problem.canChoose) {
            Button(entry::open) { Text(entry.word("again")) }
        }
    }
    if (state != Original.Loading && state !is Original.Showing) return
    LaunchedEffect(document) {
        val extension = original.previewName?.substringAfterLast('.', "")?.lowercase()
        if (extension.isNullOrEmpty() || !extension.all { it.isLetterOrDigit() }) {
            send(Original.Problem.NoViewer)
            return@LaunchedEffect
        }
        copies.deleteRecursively()
        val folder = File(copies, UUID.randomUUID().toString())
        val copy = File(folder, "document.$extension")
        // The download can outlive this page. Keep its state visible to a swap until it finishes.
        val preview = { state }
        store.previews.add(preview)
        try {
            val result = withContext(NonCancellable) { store.preview(document, table.folders, copy) }
            ensureActive()
            send(result)
            if (result is Original.Showing) {
                runCatching { viewer.launch(viewOriginal(context, copy)) }.onFailure {
                    send(if (it is ActivityNotFoundException) Original.Problem.NoViewer else Original.Problem.Failed)
                }
                if (state is Original.Showing) awaitCancellation()
            }
        } finally {
            store.previews.remove(preview)
            if (state !is Original.Showing && state != Original.Done) folder.deleteRecursively()
        }
    }
}
