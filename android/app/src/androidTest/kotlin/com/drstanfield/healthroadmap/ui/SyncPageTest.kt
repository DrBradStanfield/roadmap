package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.CloudStep.Status
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.sampleIntent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** US-83 AC6. Check what the accessibility tree offers, at twice the text size. */
class SyncPageTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    @Test
    fun page() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val status = mutableStateOf(Status("onPhone"))
        val sheet = mutableStateOf<SyncSheet>(SyncSheet.Connect)
        var connects = 0
        var presses = 0
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    RoadmapTheme {
                        val sync = SyncControls(words, status.value, SignInState.None) {}
                        SyncPage(sync, sheet.value, { presses++ }) { connects++ }
                    }
                }
            }
        }
        fun row(key: String) = stage.onNodeWithText(words.getValue(key))
        row("record").assertExists()
        stage.onNodeWithContentDescription(words.getValue("picture")).assertExists()
        row("connect").performScrollTo().performClick()
        assertEquals(1, connects)
        sheet.value = SyncSheet.Page
        row("invite").assertExists()
        stage.assertNothingIsCut()
        for (key in listOf("connecting", "saving", "synced", "disconnecting")) {
            status.value = Status(key)
            row(key).assertExists()
            if (key == "synced") row("now").performScrollTo().performClick() else row("now").assertIsNotEnabled()
            stage.assertNothingIsCut()
        }
        assertEquals(1, presses)
        for (reason in listOf("sign-in", "too-new", "storage-full", "unreachable", "busy")) {
            status.value = Status("problem", problem = buildJsonObject { put("kind", reason) })
            row(reason).assertExists()
            if (reason == "sign-in") row("again").assertIsEnabled()
            stage.assertNothingIsCut()
        }
        status.value = Status("onPhone")
        sheet.value = SyncSheet.Refused("different-record")
        stage.onNodeWithText("different-record").assertExists()
        stage.assertNothingIsCut()
    }
}
