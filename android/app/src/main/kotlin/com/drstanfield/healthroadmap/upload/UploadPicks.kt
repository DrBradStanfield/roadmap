package com.drstanfield.healthroadmap.upload

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import java.io.File
import java.io.InputStream

class CaptureProvider : FileProvider()

internal object UploadPicks {
    val folder = ActivityResultContracts.OpenDocumentTree()
    val documents = ActivityResultContracts.OpenMultipleDocuments()
    val photos = ActivityResultContracts.PickMultipleVisualMedia()
    val images = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
    val camera = ActivityResultContracts.TakePicture()
    fun types(rules: FileRules) = (rules.types.values + "application/zip").distinct().toTypedArray()
}

internal fun UploadCache.document(uri: Uri, signal: android.os.CancellationSignal = android.os.CancellationSignal()): HeldFile = reading("bytesUnreadable") {
    check(uri.scheme == "content")
    val resolver = context.contentResolver
    val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
    val row = resolver.query(uri, columns, null, null, null, signal)?.use {
        check(it.moveToFirst())
        val size = it.getColumnIndex(OpenableColumns.SIZE)
        checkNotNull(it.getString(it.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME))) to
            if (size < 0 || it.isNull(size)) 0L else it.getLong(size)
    }
    val (name, length) = checkNotNull(row)
    document(name, length, { resolver.getType(uri) }) { checkNotNull(resolver.openInputStream(uri)) }
}

internal fun UploadCache.document(
    name: String, length: Long, mime: () -> String?, open: () -> InputStream,
): HeldFile {
    val known = rules.listedType(name)
    val type = known ?: runCatching(mime).getOrNull().orEmpty()
    val zip = type == "application/zip"
    val limit = if (zip) rules.zipBytes else rules.limits.fileBytes
    fun listing(size: Long, reason: String = "bytesUnreadable") =
        HeldFile(name, type, File(root.child(), "source"), !zip, size, failure = reason)
    if (length > limit || (known == null && !zip)) return listing(length.coerceAtLeast(0))
    return try {
        hold(name, type, !zip) { file ->
            open().use { input -> file.outputStream().use { input.copyLimited(it, limit) } }
        }
    } catch (failure: ReadFailure) {
        if (Thread.currentThread().isInterrupted) throw failure
        listing(if (failure.reason == "tooLarge") limit + 1 else 0, failure.reason)
    }
}

private fun Context.uri(file: File) =
    FileProvider.getUriForFile(this, packageName + ".capture", file)

internal fun Context.releaseShot(file: File) {
    runCatching { revokeUriPermission(uri(file), Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION) }
    file.delete()
}

internal sealed interface Shot {
    data object Ready : Shot
    data object Waiting : Shot
    data object Closed : Shot

    enum class Event { Launch, Finish }

    fun transition(event: Event): Shot = when (event) {
        Event.Launch -> if (this == Ready) Waiting else this
        Event.Finish -> Closed
    }
}

internal class Capture(private val files: UploadCache) : AutoCloseable {
    private val file = reading { File.createTempFile("shot", ".jpg", files.camera) }

    private var shot: Shot = Shot.Ready

    @Synchronized
    fun launch(launcher: ActivityResultLauncher<Uri>) = reading {
        check(shot == Shot.Ready && file.exists())
        shot = shot.transition(Shot.Event.Launch)
        try {
            launcher.launch(files.context.uri(file))
        } catch (error: Exception) {
            close()
            throw error
        }
    }

    @Synchronized
    fun result(taken: Boolean): HeldFile? = use {
        if (taken && shot == Shot.Waiting && file.exists()) reading { files.photo(files.context.uri(file)) } else null
    }

    @Synchronized
    override fun close() {
        shot = shot.transition(Shot.Event.Finish)
        files.context.releaseShot(file)
    }
}
