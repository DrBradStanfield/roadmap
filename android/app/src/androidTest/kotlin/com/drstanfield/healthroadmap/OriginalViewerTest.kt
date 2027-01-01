package com.drstanfield.healthroadmap

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfDocument
import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.setContent
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.core.app.ActivityOptionsCompat
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.cloud.DropboxStoreTest
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.Original
import com.drstanfield.healthroadmap.record.OriginalTable
import com.drstanfield.healthroadmap.record.open
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** US-83 AC4 */
class OriginalViewerTest {
    @get:Rule val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    private val context = instrumentation.targetContext
    private val copies = File(context.cacheDir, "originals")
    private val opened = CopyOnWriteArrayList<Uri>()
    private val viewer = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                opened.add(checkNotNull((input as Intent).data))
                dispatchResult(requestCode, Activity.RESULT_OK, null)
            }
        }
    }

    private fun open(number: Int): File {
        val button = stage.onNodeWithText(words.getValue("open"))
        button.performClick()
        stage.waitUntil(20_000) { opened.size == number }
        button.assertIsEnabled()
        val bytes = checkNotNull(context.contentResolver.openInputStream(opened.last())).use { it.readBytes() }
        assertArrayEquals(byteArrayOf(1), bytes)
        return copies.walkTopDown().single { it.isFile }
    }

    private val words = Json.decodeFromString<OriginalTable>(appText("originals.json")).words

    @Test fun returnKeepsTheCopyUntilAnotherOpensOrThePageCloses() {
        try {
            show("txt") { it.writeBytes(byteArrayOf(1)) }
            val first = open(1)
            val second = open(2)
            assertFalse(first.exists())
            stage.activityRule.scenario.onActivity { it.setContent {} }
            stage.waitForIdle()
            assertFalse(second.exists())
        } finally {
            copies.deleteRecursively()
        }
    }

    @Test fun pictureStaysInsideUS83AC66() = preview("png") { file ->
        file.outputStream().use { Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun pdfScrollsUS83AC66() = preview("pdf", 5) { file ->
        val pdf = PdfDocument()
        repeat(6) {
            pdf.finishPage(pdf.startPage(PdfDocument.PageInfo.Builder(200, 300, it + 1).create()))
        }
        file.outputStream().use { pdf.writeTo(it) }
        pdf.close()
    }

    private fun show(extension: String, write: (File) -> Unit) {
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalActivityResultRegistryOwner provides viewer) {
                    PreviewButton("file.$extension", words, remember { mutableSetOf<() -> Original>() }) { file ->
                        check(file.parentFile?.mkdirs() == true)
                        write(file)
                        Original.Showing(file)
                    }
                }
            }
        }
    }

    private fun preview(extension: String, last: Int = 0, write: (File) -> Unit) {
        try {
            show(extension, write)
            stage.onNodeWithText(words.getValue("open")).performClick()
            fun waitForPage(index: Int) = stage.waitUntil(10_000) {
                stage.onAllNodesWithTag("original.$index").fetchSemanticsNodes().isNotEmpty()
            }
            waitForPage(0)
            if (last > 0) {
                stage.onNodeWithTag("original.pages").performScrollToIndex(last)
                waitForPage(last)
            }
            assertTrue(opened.isEmpty())
            stage.onNodeWithText(words.getValue("share")).assertIsEnabled()
            val file = copies.walkTopDown().single { it.isFile }
            val intent = shareOriginal(context, file)
            assertEquals(Intent.ACTION_SEND, intent.action)
            assertTrue(intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
            assertEquals(viewOriginal(context, file).data, intent.clipData?.getItemAt(0)?.uri)
            instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
            stage.waitUntil(10_000) { !file.exists() }
            stage.onNodeWithText(words.getValue("open")).assertIsEnabled()
        } finally {
            copies.deleteRecursively()
        }
    }

    @Test fun damagedPdfStaysPrivateUS83AC66() {
        val box = DropboxStoreTest()
        try {
            box.withOriginal { store ->
                val row = checkNotNull(store.open?.health?.screen?.myData?.documents).others.single()
                stage.activityRule.scenario.onActivity { activity ->
                    activity.setContent {
                        CompositionLocalProvider(LocalActivityResultRegistryOwner provides viewer, LocalOriginals provides store) {
                            OriginalViewer(row)
                        }
                    }
                }
                stage.onNodeWithText(words.getValue("open")).performClick()
                stage.waitUntil(20_000) { stage.onAllNodesWithText(words.getValue("failed")).fetchSemanticsNodes().isNotEmpty() }
                assertTrue(opened.isEmpty())
                assertFalse(copies.walkTopDown().any { it.isFile })
            }
        } finally {
            box.leave()
            copies.deleteRecursively()
        }
    }
}
