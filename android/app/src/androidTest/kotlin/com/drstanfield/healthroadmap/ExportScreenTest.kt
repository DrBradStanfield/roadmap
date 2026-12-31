package com.drstanfield.healthroadmap

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.ui.ExportRow
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test

/** US-83 AC16 */
class ExportScreenTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    @Suppress("DEPRECATION")
    @Test
    fun theWarningAndTheReadOnlyFileOfferedToTheChooser() {
        val context = stage.activity.application
        val export = RecordExport(context)
        stage.activityRule.scenario.onActivity { it.setContent { RoadmapTheme { ExportRow(export, true) } } }
        val name = "health-roadmap.json"
        stage.onNodeWithText("Export shares $name, the same file the website keeps. Anyone you give it to can read your health record.").assertIsDisplayed()
        val button = stage.onNodeWithText("Export my record")
        button.performClick()
        button.assertIsNotEnabled()
        val file = stage.runOnIdle { (export.state as Export.Writing).file }
        try {
            val chooser = shareRecord(context, file, "{}")
            assertEquals(Intent.ACTION_CHOOSER, chooser.action)
            val send = checkNotNull(chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT))
            assertEquals(Intent.ACTION_SEND, send.action)
            assertEquals("application/json", send.type)
            assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, send.flags)
            val uri = checkNotNull(send.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            assertEquals("content", uri.scheme)
            assertEquals(name, uri.lastPathSegment)
            assertEquals("{}", context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() })
            stage.runOnIdle { export.ready(file) }
        } finally {
            stage.runOnIdle { export.finish() }
        }
        assertFalse(file.exists())
    }
}
