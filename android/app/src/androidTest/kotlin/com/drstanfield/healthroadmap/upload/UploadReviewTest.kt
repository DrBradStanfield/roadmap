package com.drstanfield.healthroadmap.upload

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import com.drstanfield.healthroadmap.engine.appText
import kotlinx.serialization.json.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.*
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.sampleIntent
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.Rule

/** US-83 AC20 */
class UploadReviewTest {
    @get:Rule val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    class Screen : ViewModel() { internal val controls = ReviewControls() }
    private val taps = mutableListOf<String>()
    private val row = UploadViewValueRow("file", "ref", "ordinary", ticked = true)
    private val note = UploadViewFileLine("file", "source", "notice")
    private val view = UploadView(
        summary = "summary", refused = "refused", alreadySaved = "known",
        sections = listOf(
            UploadViewSection.Undated("file", "missing", "day", "undated", "choose"),
            UploadViewSection.Unsure("unsure", "footer", listOf(
                row.copy(question = "question", unitNote = "unit note", copy = "copy", error = "error", dayLine = "day line"),
                row.copy(label = "alternative", replace = "replace", replaceLabel = "replace held",
                    held = "held", replaces = "prior", conflict = "different"),
                row.copy(label = "locked", conflict = "conflict"),
            )),
            UploadViewSection.Failed("failed", listOf(note.copy(line = "reason")), "retry"),
            UploadViewSection.NotSaved("omitted", listOf("skipped"), "explanation"),
        ),
        notices = listOf(note),
        sure = UploadViewSure("sure", "expand", listOf(row.copy(label = "certain")), "collapse"),
        files = UploadViewFiles("files", listOf(UploadViewFileRow("file", "source", "status"))),
        progress = UploadViewProgress(1, 2, "progress", "archive"), stop = UploadViewStop("stop"),
        save = UploadViewSave("save", true, "why", "problem"), doneLabel = "finish",
    )

    private fun show(page: UploadView = view) {
        stage.activityRule.scenario.onActivity { activity ->
            val controls = ViewModelProvider(activity)[Screen::class.java].controls
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    UploadReview(page, controls, "close", { id, change -> taps.add(id + change) },
                        { taps.add("stop") }, { taps.add("retry") }, { taps.add("save") }, { taps.add("finish") })
                }
            }
        }
        stage.waitForIdle()
    }

    private fun find(text: String): SemanticsNodeInteraction {
        stage.onNodeWithTag("upload.review").performScrollToNode(hasText(text))
        return stage.onNodeWithText(text).assertIsDisplayed()
    }

    @Test fun agreementFollowsTheParagraphs() {
        val words = Json.parseToJsonElement(appText("shared-chat.json")).jsonObject.getValue("uploadConsent").jsonObject
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        ConsentPage(words) { taps.add("agree") }
                    }
                }
            }
        }
        stage.onNodeWithText(words.getValue("title").jsonPrimitive.content).assertIsDisplayed()
        words.getValue("paragraphs").jsonArray.forEach {
            stage.onNodeWithText(it.jsonPrimitive.content.replace("**", "")).performScrollTo().assertIsDisplayed()
        }
        assertEquals(emptyList<String>(), taps)
        stage.onNodeWithText(words.getValue("agree").jsonPrimitive.content).performScrollTo().performClick()
        assertEquals(listOf("agree"), taps)
    }

    @Test fun sectionsAndActions() {
        show()
        for (word in listOf("summary", "known", "refused", "progress", "archive")) find(word)
        find("stop").performClick()
        find("missing")
        find("undated")
        find("choose").performClick()
        stage.onNodeWithText("finish").assertIsNotEnabled()
        stage.onNodeWithText("close").performClick()
        for (word in listOf("unsure", "day line", "question", "unit note", "copy", "error")) find(word)
        find("ordinary").assertIsOn().performClick()
        find("different")
        find("held")
        find("replace")
        stage.onNodeWithContentDescription("replace held").assertIsOff().performClick()
        find("locked").assert(!hasClickAction())
        for (word in listOf("conflict", "footer", "failed", "reason")) find(word)
        find("retry").performClick()
        find("omitted").performClick()
        for (word in listOf("skipped", "explanation", "notice", "sure")) find(word)
        find("expand").performClick()
        find("certain").assertIsOn()
        find("files").performClick()
        find("status")
        find("save").performClick()
        find("why")
        find("problem")
        assertEquals(listOf("stop", """file{"tick":"ref","on":false}""",
            """file{"replace":"ref","correctsId":"prior"}""", "retry", "save"), taps)
        stage.activityRule.scenario.recreate()
        show()
        for (word in listOf("skipped", "collapse", "certain", "status")) find(word)
    }

    @Test fun completion() {
        show(view.copy(done = UploadViewDone("complete", "archived", "unstored", listOf("warning"), listOf("lost"))))
        for (word in listOf("complete", "archived", "unstored", "warning", "lost")) find(word)
        find("omitted").performClick()
        find("skipped")
        find("files").performClick()
        find("status")
        find("finish").performClick()
        assertEquals(listOf("finish"), taps)
    }

    @Test fun unseenDocumentsBlockSave() {
        show(view.copy(documents = UploadViewDocuments("documents", emptyList())))
        find("documents")
        find("save").assertIsNotEnabled()
    }
}
