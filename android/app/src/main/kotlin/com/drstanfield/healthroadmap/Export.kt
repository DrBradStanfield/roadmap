package com.drstanfield.healthroadmap

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.record.open
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal sealed interface Export {
    data object Idle : Export
    data class Writing(val file: File) : Export
    data class Sharing(val file: File) : Export
    data object Failed : Export
}

internal sealed interface ExportEvent {
    data class Start(val file: File) : ExportEvent
    data class Ready(val file: File) : ExportEvent
    data object Error : ExportEvent
    data object Returned : ExportEvent
    data object End : ExportEvent
}

internal fun transition(state: Export, event: ExportEvent): Export = when (event) {
    is ExportEvent.Start -> if (state == Export.Idle || state == Export.Failed) Export.Writing(event.file) else state
    is ExportEvent.Ready -> if (state == Export.Writing(event.file)) Export.Sharing(event.file) else state
    ExportEvent.Error -> if (state is Export.Writing || state is Export.Sharing) Export.Failed else state
    ExportEvent.Returned -> if (state is Export.Sharing) Export.Idle else state
    ExportEvent.End -> Export.Idle
}

internal class RecordExport(private val context: Context) {
    var state: Export by mutableStateOf(Export.Idle)
        private set

    fun start(name: String) {
        val folder = File(context.exports, UUID.randomUUID().toString())
        val next = transition(state, ExportEvent.Start(File(folder, name)))
        if (next != state) context.exports.deleteRecursively()
        state = next
    }

    fun ready(file: File) {
        state = transition(state, ExportEvent.Ready(file))
    }

    // The chooser can return before the receiving app opens the file.
    fun returned() {
        state = transition(state, ExportEvent.Returned)
    }

    fun cancel() {
        val writing = state as? Export.Writing ?: return
        state = transition(writing, ExportEvent.End)
        writing.file.discard()
    }

    fun finish() {
        state = transition(state, ExportEvent.End)
        context.exports.deleteRecursively()
    }

    fun fail() {
        val before = state
        state = transition(before, ExportEvent.Error)
        when (before) {
            is Export.Sharing -> before.file.discard()
            is Export.Writing -> before.file.discard()
            else -> Unit
        }
    }
}

internal val Context.exports get() = File(cacheDir, "exports")

private fun File.discard() {
    delete()
    parentFile?.delete()
}

internal fun shareRecord(context: Context, file: File, text: String): Intent {
    check(file.parentFile?.mkdirs() == true)
    file.writeText(text)
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.export", file)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/json"
        clipData = ClipData.newRawUri(file.name, uri)
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    return Intent.createChooser(send, null)
}

@Composable
internal fun ShareRecord(model: RecordModel) {
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { model.export.returned() }
    val context = LocalContext.current
    ShareRecord(model, { file, text -> withContext(Dispatchers.IO) { shareRecord(context, file, text) } }) { launcher.launch(it) }
}

@Composable
internal fun ShareRecord(model: RecordModel, prepare: suspend (File, String) -> Intent, launch: (Intent) -> Unit) {
    val export = model.export
    val writing = export.state as? Export.Writing ?: return
    LaunchedEffect(writing) {
        val record = model.store.open
        if (record == null) return@LaunchedEffect export.fail()
        try {
            val chooser = prepare(writing.file, record.text)
            if (export.state == writing && model.store.open === record && model.state.value.pages.lastOrNull() == Page.AboutYou) {
                export.ready(writing.file)
                launch(chooser)
            } else if (export.state == writing) export.fail()
        } catch (e: CancellationException) {
            if (export.state == writing) export.cancel()
            throw e
        } catch (_: Exception) {
            if (export.state == writing || export.state == Export.Sharing(writing.file)) export.fail()
        } finally {
            if (export.state != Export.Sharing(writing.file)) writing.file.discard()
        }
    }
}
