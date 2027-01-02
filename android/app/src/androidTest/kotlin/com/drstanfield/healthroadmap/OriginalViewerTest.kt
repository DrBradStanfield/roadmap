package com.drstanfield.healthroadmap

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfDocument
import androidx.activity.compose.setContent
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.cloud.DropboxStoreTest
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.*
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** US-83 AC4, AC66 */
class OriginalViewerTest {
    @get:Rule val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    private val scenario get() = stage.activityRule.scenario
    private val copies = File(instrumentation.targetContext.cacheDir, "originals")
    private val words = Json.decodeFromString<OriginalTable>(appText("originals.json")).words
    private val shared = mutableListOf<Intent>()

    private fun pdf(): ByteArray {
        val pdf = PdfDocument()
        repeat(6) { pdf.finishPage(pdf.startPage(PdfDocument.PageInfo.Builder(200, 300, it + 1).create())) }
        return ByteArrayOutputStream().also { pdf.writeTo(it) }.toByteArray().also { pdf.close() }
    }

    private fun show(store: RecordStore) {
        val row = checkNotNull(store.open?.health?.screen?.myData?.documents).others.single()
        scenario.onActivity { activity ->
            val factory = viewModelFactory { initializer { RecordModel(activity.application, store) } }
            val model = ViewModelProvider(activity, factory)["preview", RecordModel::class.java]
            activity.setContent {
                CompositionLocalProvider(LocalOriginals provides model) {
                    OriginalViewer(row) { shared.add(it) }
                }
            }
        }
    }

    private fun preview(bytes: ByteArray = pdf(), check: (RecordStore) -> Unit) {
        val box = DropboxStoreTest()
        try {
            box.withOriginal(bytes) { store ->
                show(store)
                stage.waitUntil(10_000) { stage.onAllNodesWithText(words.getValue("open")).fetchSemanticsNodes().isNotEmpty() }
                stage.onNodeWithText(words.getValue("open")).performClick()
                check(store)
            }
        } finally {
            scenario.onActivity { it.setContent {} }
            stage.waitForIdle()
            box.leave()
            copies.deleteRecursively()
        }
    }

    private fun page(index: Int = 0): File {
        stage.waitUntil(20_000) { stage.onAllNodesWithTag("original.$index").fetchSemanticsNodes().isNotEmpty() }
        stage.onNodeWithContentDescription("Page ${index + 1} of 6").assertIsDisplayed()
        return copies.walkTopDown().single { it.isFile }
    }

    @Test fun recreationKeepsThePageAndCopy() = preview { store ->
        val file = page()
        stage.onNodeWithTag("original.pages").performScrollToIndex(4)
        page(4)
        scenario.recreate()
        show(store)
        assertEquals(file, page(4))
        stage.runOnIdle { assertTrue(store.previews.any { it() is Original.Showing }) }
        instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
        stage.waitUntil(10_000) { !file.exists() }
        stage.onNodeWithText(words.getValue("open")).assertIsEnabled()
    }

    @Test fun eraseClosesThePage() = preview { store ->
        val file = page()
        assertTrue(runBlocking { store.erases() }.recordDeleted)
        stage.onNodeWithTag("original.pages").assertDoesNotExist()
        assertFalse(file.exists())
    }

    private fun shareThenDone(): File {
        val file = page()
        stage.onNodeWithText(words.getValue("share")).performClick()
        stage.onNodeWithText("Done").performClick()
        stage.onNodeWithTag("original.pages").assertDoesNotExist()
        assertEquals(Intent.ACTION_CHOOSER, shared.single().action)
        assertTrue(file.isFile)
        return file
    }

    @Test fun anotherOpenRemovesTheSharedCopy() = preview {
        val first = shareThenDone()
        stage.onNodeWithText(words.getValue("open")).performClick()
        assertNotEquals(first, page())
        assertFalse(first.exists())
    }

    @Test fun shareThenDoneKeepsTheCopyUntilLeaving() = preview {
        val file = shareThenDone()
        scenario.onActivity { it.setContent {} }
        stage.waitUntil(10_000) { !file.exists() }
    }

    @Test fun damagedPdfStaysPrivate() = preview(byteArrayOf(1)) {
        stage.waitUntil(20_000) { stage.onAllNodesWithText(words.getValue("failed")).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(shared.isEmpty())
        stage.waitUntil(10_000) { copies.walkTopDown().none { it.isFile } }
    }

    @Test fun aKindThePhoneCannotShowSaysSo() = preview { store ->
        page()
        stage.runOnIdle {
            val record = checkNotNull(store.open)
            val row = checkNotNull(record.health.screen.myData.documents).others.single()
            val key = PreviewKey(row, record.session, record.seen.erase, record.seen.epoch, store.eraser.generation.value)
            ViewModelProvider(stage.activity)["preview", RecordModel::class.java].originals.load(key, null, emptySet())
        }
        stage.onNodeWithText(words.getValue("kind")).assertIsDisplayed()
        stage.onNodeWithTag("original.pages").assertDoesNotExist()
        assertFalse(copies.walkTopDown().any { it.isFile })
    }

    @Test fun aLateDrawAfterCloseHasNoAnswer() = runBlocking {
        val file = File.createTempFile("pages", ".pdf", instrumentation.targetContext.cacheDir)
        val reader = PageReader()
        file.writeBytes(pdf())
        val job = launch { reader.read(file) }
        try {
            val opened = withTimeout(10_000) { snapshotFlow { reader.state }.first { it != OpenedFile.Opening } }
            assertEquals(6, (opened as OpenedFile.Open).count)
            assertTrue(checkNotNull(reader.draw(6, 200, 1f)).isFailure)
            assertEquals(400, checkNotNull(reader.draw(1, 200, 2f)).getOrThrow().width)
        } finally {
            job.cancelAndJoin()
            file.delete()
        }
        assertEquals(OpenedFile.Closed, reader.state)
        assertNull(reader.draw(1, 200, 1f))
    }

    @Test fun pictureStaysInside() {
        val file = File.createTempFile("picture", ".png", instrumentation.targetContext.cacheDir)
        try {
            file.outputStream().use { Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
            scenario.onActivity { it.setContent { OriginalPage(file, words, rememberLazyListState(), {}, {}, {}) } }
            stage.waitUntil(10_000) { stage.onAllNodesWithTag("original.0").fetchSemanticsNodes().isNotEmpty() }
            stage.onNodeWithText(words.getValue("share")).assertIsEnabled()
        } finally {
            file.delete()
        }
    }
}
