package com.drstanfield.healthroadmap.upload

import android.database.Cursor
import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import com.drstanfield.healthroadmap.bridge.UploadVerdict
import com.drstanfield.healthroadmap.entry.Unprinted
import android.database.ContentObserver
import android.os.CancellationSignal
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

private class Report(val name: String, val id: String, val size: Long) : Unprinted()

internal suspend fun <T> providerRead(read: (CancellationSignal) -> T): T = coroutineScope {
    val signal = CancellationSignal()
    val watcher = launch(Dispatchers.IO, start = CoroutineStart.UNDISPATCHED) {
        try { awaitCancellation() } finally { signal.cancel() }
    }
    try { runInterruptible(Dispatchers.IO) { read(signal) } } finally { watcher.cancel() }
}

internal suspend fun UploadCache.folder(
    tree: Uri, limit: Int,
    query: (Uri, Array<String>, CancellationSignal) -> Cursor? = { uri, cols, signal -> context.contentResolver.query(uri, cols, null, null, null, signal) },
    open: (Uri) -> java.io.InputStream = { checkNotNull(context.contentResolver.openInputStream(it)) },
    waitMs: Long = 30_000,
    verdicts: suspend (String) -> List<UploadVerdict>,
): List<HeldFile> {
    check(tree.scheme == "content")
    fun uri(id: String) = DocumentsContract.buildDocumentUriUsingTree(tree, id)
    val reports = providerRead { signal ->
        reports(tree, limit) { uri, columns -> loaded(waitMs) { checkNotNull(query(uri, columns, signal)) } }
    }
    val request = buildJsonObject {
        putJsonArray("files") {
            for (report in reports) addJsonObject { put("name", report.name); put("bytes", report.size) }
        }
    }
    val answers = verdicts(request.toString())
    check(answers.size == reports.size)
    val selected = reports.zip(answers).filter { it.second == UploadVerdict.KEEP || it.second == UploadVerdict.TOO_LARGE }
    if (selected.isEmpty()) throw ReadFailure("folderEmpty")
    var left = rules.limits.folderBytes
    for ((report, answer) in selected) {
        if (answer != UploadVerdict.KEEP) continue
        if (report.size > left) throw ReadFailure("folderTooLarge")
        left -= report.size
    }
    return runInterruptible(Dispatchers.IO) {
        readAll(selected, "folderTooLarge") { (report, answer) ->
            document(report.name, report.size, { null }) {
                check(answer == UploadVerdict.KEEP)
                open(uri(report.id))
            }
        }
    }
}

private fun loaded(waitMs: Long, query: () -> Cursor): Cursor {
    val end = android.os.SystemClock.elapsedRealtime() + waitMs
    while (true) {
        val cursor = query()
        val changed = CountDownLatch(1)
        runCatching {
            cursor.registerContentObserver(object : ContentObserver(null) {
                override fun onChange(selfChange: Boolean) = changed.countDown()
            })
            if (!cursor.extras.getBoolean(DocumentsContract.EXTRA_LOADING)) return cursor
            val left = end - android.os.SystemClock.elapsedRealtime()
            if (left <= 0 || !changed.await(left, TimeUnit.MILLISECONDS)) throw ReadFailure("folderLoading")
        }.also { cursor.close() }.getOrThrow()
    }
}

private fun UploadCache.reports(
    tree: Uri, limit: Int, query: (Uri, Array<String>) -> Cursor?,
): List<Report> {
    val rootId = DocumentsContract.getTreeDocumentId(tree)
    val title = checkNotNull(query(DocumentsContract.buildDocumentUriUsingTree(tree, rootId), arrayOf(Document.COLUMN_DISPLAY_NAME))).use {
        check(it.moveToFirst())
        checkNotNull(it.getString(0))
    }
    val pending = ArrayDeque<Pair<String, String>>()
    pending.add(rootId to title)
    val visited = mutableSetOf<String>()
    val found = mutableListOf<Report>()
    val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE)
    var left = limit
    while (pending.isNotEmpty()) {
        val (parent, path) = pending.removeFirst()
        if (!visited.add(parent)) continue
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
        checkNotNull(query(children, columns)).use { rows ->
            while (rows.moveToNext()) {
                check(!Thread.currentThread().isInterrupted)
                val leaf = rows.getString(1) ?: continue
                if (leaf.startsWith('.')) continue
                if (--left < 0) throw ReadFailure("folderTooBig")
                val id = checkNotNull(rows.getString(0))
                val name = "$path/$leaf"
                if (rows.getString(2) == Document.MIME_TYPE_DIR) pending.add(id to name)
                else if (leaf.substringAfterLast('.', "").lowercase() in rules.types) {
                    found.add(Report(name, id, if (rows.isNull(3)) 0 else rows.getLong(3).coerceAtLeast(0)))
                }
            }
        }
    }
    if (found.isEmpty()) throw ReadFailure("folderEmpty")
    val order = (Collator.getInstance() as RuleBasedCollator).apply { setNumericCollation(true) }
    return found.sortedWith { a, b -> order.compare(a.name, b.name) }.take(checkNotNull(rules.limits.filesPerPick).toInt())
}
