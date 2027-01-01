package com.drstanfield.healthroadmap

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.setContent
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.app.ActivityOptionsCompat
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.cloud.DropboxStoreTest
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.OriginalTable
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.upload.Door
import com.drstanfield.healthroadmap.upload.LocalUploads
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
        val words = Json.decodeFromString<OriginalTable>(appText("originals.json")).words
        val button = stage.onNodeWithText(words.getValue("open"))
        button.performClick()
        stage.waitUntil(20_000) { opened.size == number }
        button.assertIsEnabled()
        val bytes = checkNotNull(context.contentResolver.openInputStream(opened.last())).use { it.readBytes() }
        assertArrayEquals(byteArrayOf(1), bytes)
        return copies.walkTopDown().single { it.isFile }
    }

    /** US-83 AC53 */
    @Test fun changedOriginalOffersANewUploadWithoutWriting() {
        val box = DropboxStoreTest()
        try {
            box.withChangedOriginal { store, entry ->
                val row = checkNotNull(store.open?.health?.screen?.myData?.documents).others.single()
                val words = Json.decodeFromString<OriginalTable>(appText("originals.json")).words
                stage.activityRule.scenario.onActivity { activity ->
                    activity.setContent {
                        CompositionLocalProvider(LocalOriginals provides store, LocalUploads provides entry,
                            LocalActivityResultRegistryOwner provides viewer) { OriginalViewer(row) }
                    }
                }
                stage.onNodeWithText(words.getValue("open")).performClick()
                stage.waitUntil(20_000) {
                    stage.onAllNodesWithText(words.getValue("changed")).fetchSemanticsNodes().isNotEmpty()
                }
                stage.onNodeWithText(entry.word("again")).performClick()
                stage.waitUntil(20_000) { entry.door == Door.Sources || entry.door == Door.Consent }
                assertTrue(opened.isEmpty())
                stage.runOnIdle { entry.close() }
            }
        } finally {
            box.leave()
        }
    }

    @Test fun returnKeepsTheCopyUntilAnotherOpensOrThePageCloses() {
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
                val first = open(1)
                val second = open(2)
                assertFalse(first.exists())
                stage.activityRule.scenario.onActivity { it.setContent {} }
                stage.waitForIdle()
                assertFalse(second.exists())
            }
        } finally {
            box.leave()
            copies.deleteRecursively()
        }
    }
}
