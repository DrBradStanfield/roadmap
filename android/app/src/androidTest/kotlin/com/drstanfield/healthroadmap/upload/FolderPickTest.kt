package com.drstanfield.healthroadmap.upload

import android.app.Activity
import android.content.Intent
import android.database.MatrixCursor
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.record.StoreStage
import java.io.InputStream
import kotlinx.coroutines.*
import android.os.CancellationSignal
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC50 */
class FolderPickTest {
    private val context = instrumentation.targetContext
    private val engine = EngineClient(StoreStage.engine, "")
    private val root = DocumentsContract.buildTreeDocumentUri("test", "root")
    private val names = listOf("10.pdf", ".a.pdf", "2.JPG", "3.png", "4.heic", "5.jpeg", "6.zip", "7.txt")

    private fun listing(uri: Uri, columns: Array<String>, signal: CancellationSignal) = MatrixCursor(columns).apply {
        signal.throwIfCanceled()
        when {
            columns.size == 1 -> addRow(arrayOf<Any>("folder"))
            DocumentsContract.getDocumentId(uri) == "root" -> {
                addRow(arrayOf("sub", "nested", Document.MIME_TYPE_DIR, null))
                addRow(arrayOf("hidden", ".hidden", Document.MIME_TYPE_DIR, null))
            }
            else -> {
                assertEquals("sub", DocumentsContract.getDocumentId(uri))
                addRow(arrayOf("sub", "loop", Document.MIME_TYPE_DIR, null))
                for (name in names) addRow(arrayOf(name, name, "application/octet-stream", null))
            }
        }
    }

    @Test fun loadingSubfolderWaitsForNotificationOrTimesOut() = runBlocking<Unit> {
        UploadCache(context, FileRules(checkNotNull(engine.uploadRules()))).use { cache ->
            for (notify in listOf(false, true)) {
                var calls = 0
                val result = runCatching {
                    cache.folder(root, 9, { uri, columns, signal ->
                        if (columns.size == 1 || DocumentsContract.getDocumentId(uri) != "sub" || calls++ > 0)
                            listing(uri, columns, signal)
                        else object : MatrixCursor(columns) {
                            override fun getExtras() = android.os.Bundle().apply { putBoolean(DocumentsContract.EXTRA_LOADING, true) }
                            override fun registerContentObserver(observer: android.database.ContentObserver) {
                                super.registerContentObserver(observer)
                                if (notify) observer.onChange(false)
                            }
                        }
                    }, { byteArrayOf(1).inputStream() }, waitMs = 500) { checkNotNull(engine.uploadVerdicts(it)).files }
                }
                if (notify) assertEquals(5, result.getOrThrow().size)
                else assertEquals("folderLoading", (result.exceptionOrNull() as ReadFailure).reason)
            }
        }
    }

    @Test fun closingCancelsTheQuery() = runBlocking<Unit> {
        UploadCache(context, FileRules(checkNotNull(engine.uploadRules()))).use { cache ->
            val started = CompletableDeferred<CancellationSignal>()
            val job = launch {
                cache.folder(root, 9, { _, _, signal ->
                    started.complete(signal)
                    val stopped = java.util.concurrent.CountDownLatch(1)
                    signal.setOnCancelListener { stopped.countDown() }
                    stopped.await(5, java.util.concurrent.TimeUnit.SECONDS)
                    null
                }) { error("Cancelled") }
            }
            val signal = started.await()
            job.cancelAndJoin()
            assertTrue(signal.isCanceled)
        }
    }

    @Test fun statedAndActualBytesAreBothBounded() = runBlocking<Unit> {
        val answer = JSONObject(checkNotNull(engine.uploadRules()))
        answer.getJSONObject("limits").put("folderBytes", 3).put("filesPerPick", 2)
        UploadCache(context, FileRules(answer.toString())).use { cache ->
            for (size in listOf(2L, null)) {
                var reads = 0
                val failure = runCatching {
                    cache.folder(root, 8, { _, columns, _ ->
                        MatrixCursor(columns).apply {
                            if (columns.size == 1) addRow(arrayOf<Any>("folder"))
                            else for (key in listOf("a.pdf", "b.pdf", "c.pdf")) addRow(arrayOf<Any?>(key, key, "", size))
                        }
                    }, { reads++; byteArrayOf(1, 2).inputStream() }) {
                        val results = checkNotNull(engine.uploadVerdicts(it)).files
                        assertEquals(2, results.size)
                        results
                    }
                }.exceptionOrNull()
                assertEquals("folderTooLarge", (failure as ReadFailure).reason)
                assertEquals(if (size == null) 2 else 0, reads)
            }
        }
    }

    @Test fun treeIsReadInNumericOrderWithUnknownSizes() = runBlocking<Unit> {
        val picker = UploadPicks.folder
        assertEquals(Intent.ACTION_OPEN_DOCUMENT_TREE, picker.createIntent(context, null).action)
        val tree = checkNotNull(picker.parseResult(Activity.RESULT_OK, Intent().setData(root)))
        val before = context.contentResolver.persistedUriPermissions.map { it.uri }
        val rules = FileRules(checkNotNull(engine.uploadRules()))
        UploadCache(context, rules).use { cache ->
            val opened = mutableListOf<String>()
            fun open(uri: Uri): InputStream {
                opened.add(DocumentsContract.getDocumentId(uri))
                return byteArrayOf(1).inputStream()
            }
            suspend fun read(limit: Int) = cache.folder(tree, limit, ::listing, ::open) {
                checkNotNull(engine.uploadVerdicts(it)).files
            }
            val reports = read(9)
            assertEquals(listOf("2.JPG", "3.png", "4.heic", "5.jpeg", "10.pdf"), opened)
            assertEquals(opened.map { "folder/nested/$it" }, reports.map { it.name })
            assertTrue(reports.all { it.length == 1L && it.original })
            assertEquals("folderTooBig", (runCatching { read(8) }.exceptionOrNull() as ReadFailure).reason)
            assertEquals(5, opened.size)
        }
        assertEquals(before, context.contentResolver.persistedUriPermissions.map { it.uri })
    }

    @Test fun subfolderInheritsTheRootDeadlineUS83AC50() = runBlocking<Unit> {
        UploadCache(context, FileRules(checkNotNull(engine.uploadRules()))).use { cache ->
            val slow = listOf<(CancellationSignal) -> Unit>(
                { Thread.sleep(60) },
                { signal ->
                    // A provider that hears only the signal, as ContentResolver does.
                    val end = System.nanoTime() + 5_000_000_000
                    while (!signal.isCanceled && System.nanoTime() < end) Unit
                    signal.throwIfCanceled()
                },
            )
            for (wait in slow) {
                val result = runCatching {
                    cache.folder(root, 9, { uri, columns, signal ->
                        if (columns.size > 1) wait(signal)
                        listing(uri, columns, signal)
                    }, { byteArrayOf(1).inputStream() }, waitMs = 100) { checkNotNull(engine.uploadVerdicts(it)).files }
                }
                assertEquals("folderLoading", (result.exceptionOrNull() as ReadFailure).reason)
            }
        }
    }
}
