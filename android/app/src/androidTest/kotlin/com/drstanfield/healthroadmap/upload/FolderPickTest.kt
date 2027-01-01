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
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC50 */
class FolderPickTest {
    private val context = instrumentation.targetContext
    private val engine = EngineClient(StoreStage.engine, "")
    private val root = DocumentsContract.buildTreeDocumentUri("test", "root")
    private val names = listOf("10.pdf", ".a.pdf", "2.JPG", "3.png", "4.heic", "5.jpeg", "6.zip", "7.txt")

    private fun listing(uri: Uri, columns: Array<String>) = MatrixCursor(columns).apply {
        when {
            columns.size == 1 -> addRow(arrayOf<Any>("folder"))
            DocumentsContract.getDocumentId(uri) == "root" -> {
                addRow(arrayOf("sub", "nested", Document.MIME_TYPE_DIR, null))
                addRow(arrayOf("hidden", ".hidden", Document.MIME_TYPE_DIR, null))
            }
            else -> {
                assertEquals("sub", DocumentsContract.getDocumentId(uri))
                for (name in names) addRow(arrayOf(name, name, "application/octet-stream", null))
            }
        }
    }

    @Test fun statedAndActualBytesAreBothBounded() = runBlocking<Unit> {
        val answer = JSONObject(checkNotNull(engine.uploadRules()))
        answer.getJSONObject("limits").put("folderBytes", 3).put("filesPerPick", 2)
        UploadCache(context, FileRules(answer.toString())).use { cache ->
            for (size in listOf(2L, null)) {
                var reads = 0
                val failure = runCatching {
                    cache.folder(root, 8, { _, columns ->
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
            val reports = read(8)
            assertEquals(listOf("2.JPG", "3.png", "4.heic", "5.jpeg", "10.pdf"), opened)
            assertEquals(opened.map { "folder/nested/$it" }, reports.map { it.name })
            assertTrue(reports.all { it.length == 1L && it.original })
            assertEquals("folderTooBig", (runCatching { read(7) }.exceptionOrNull() as ReadFailure).reason)
            assertEquals(5, opened.size)
        }
        assertEquals(before, context.contentResolver.persistedUriPermissions.map { it.uri })
    }
}
