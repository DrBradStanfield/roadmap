package com.drstanfield.healthroadmap

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.content.FileProvider
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.record.OpenRecord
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

internal val LocalOriginals = staticCompositionLocalOf<RecordModel?> { null }

internal fun shareOriginal(context: Context, file: File): Intent {
    val uri = FileProvider.getUriForFile(context, context.packageName + ".original", file)
    return Intent(Intent.ACTION_SEND).apply {
        type = context.contentResolver.getType(uri)
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(null, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}

internal data class PreviewKey(
    val document: ShelfDocument, val session: Long?, val erase: String, val epoch: Long, val generation: Long,
) : Unprinted()

private fun OpenRecord.key(document: ShelfDocument, generation: Long): PreviewKey? {
    val shelf = health.screen.myData.documents ?: return null
    if (document !in shelf.scans && document !in shelf.others) return null
    return PreviewKey(document, session, seen.erase, seen.epoch, generation)
}

internal class RecordPreview(context: Context, private val store: RecordStore, private val scope: CoroutineScope) {
    private val copies = File(context.cacheDir, "originals")
    private val requests = mutableStateMapOf<PreviewKey, Request>()

    internal class Request(val folder: File) {
        var state by mutableStateOf<Original>(Original.Idle)
            private set
        val pages = LazyListState()
        // A detached download still holds the engine until its finally block.
        val hold = { if (state == Original.Idle) Original.Loading else state }
        fun send(next: Original) { state = transition(state, next) }
    }

    operator fun get(key: PreviewKey) = requests[key]

    fun checkRecord(record: OpenRecord?) {
        val key = requests.keys.singleOrNull() ?: return
        if (record?.key(key.document, store.eraser.generation.value) != key) close()
    }

    private fun discard(request: Request) {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            withContext(NonCancellable + Dispatchers.IO) { request.folder.deleteRecursively() }
        }
    }

    fun close() {
        requests.values.forEach {
            if (it.state is Original.Showing) store.previews.remove(it.hold)
            if (it.state is Original.Showing || it.state == Original.Kept) discard(it)
            it.send(Original.Idle)
        }
        requests.clear()
    }

    fun load(key: PreviewKey, name: String?, folders: Set<String>) {
        close()
        val request = Request(File(copies, UUID.randomUUID().toString()))
        requests[key] = request
        request.send(Original.Loading)
        val extension = name?.substringAfterLast('.', "")?.lowercase()
        if (extension.isNullOrEmpty() || !extension.all { it.isLetterOrDigit() }) {
            request.send(Original.Problem.Kind)
            return
        }
        store.previews.add(request.hold)
        scope.launch {
            try {
                val result = withContext(NonCancellable) {
                    store.preview(key.document, folders, File(request.folder, "document.$extension"))
                }
                ensureActive()
                request.send(result)
            } finally {
                if (request.state !is Original.Showing) {
                    store.previews.remove(request.hold)
                    discard(request)
                }
            }
        }
    }

    fun finish(request: Request, next: Original) {
        if (request.state !is Original.Showing) return
        request.send(next)
        store.previews.remove(request.hold)
        if (request.state != Original.Kept) discard(request)
    }
}

@Composable
internal fun OriginalViewer(document: ShelfDocument, launch: (Intent) -> Unit = LocalContext.current::startActivity) {
    val model = LocalOriginals.current ?: return
    val original = document.original ?: return
    val context = LocalContext.current
    val activity = LocalActivity.current
    val store = model.store
    val previews = model.originals
    val table = produceState<OriginalTable?>(null, context) {
        value = withContext(Dispatchers.IO) {
            context.assets.open("originals.json").bufferedReader().use { Json.decodeFromString<OriginalTable>(it.readText()) }
        }
    }.value ?: return
    val record = (store.state.collectAsState().value as? StoreState.Open)?.record ?: return
    val key = record.key(document, store.eraser.generation.collectAsState().value) ?: return
    DisposableEffect(key) {
        onDispose { if (activity?.isChangingConfigurations != true && previews[key] != null) previews.close() }
    }
    val request = previews[key]
    val state = request?.state ?: Original.Idle
    val words = table.words
    Button({ previews.load(key, original.previewName, table.folders) }, enabled = state != Original.Loading && state !is Original.Showing) {
        Text(if (state == Original.Loading) stringResource(R.string.loading) else words.getValue("open"))
    }
    if (state is Original.Problem) Text(words.getValue(state.key))
    if (request != null && state is Original.Showing) {
        OriginalPage(state.file, words, request.pages, { previews.finish(request, Original.Done) }, {
            previews.finish(request, Original.Problem.Failed)
        }) {
            runCatching { launch(Intent.createChooser(shareOriginal(context, state.file), null)) }
                .onSuccess { request.send(Original.Shared(state.file)) }
        }
    }
}
