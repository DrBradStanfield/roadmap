package com.drstanfield.healthroadmap.upload

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import com.drstanfield.healthroadmap.cloud.DropboxStoreTest
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.ui.InboxSheets
import com.drstanfield.healthroadmap.ui.InboxNotice
import com.drstanfield.healthroadmap.ui.InboxSection
import com.drstanfield.healthroadmap.ui.Dates
import com.drstanfield.healthroadmap.ui.LocalSync
import com.drstanfield.healthroadmap.ui.SyncControls
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsActions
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
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.sampleIntent
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.Rule

/** US-83 AC20 */
class UploadReviewTest {
    @get:Rule val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    class Screen : ViewModel() { internal val controls = ReviewControls() }
    private val unsupported = Json.parseToJsonElement(appText("shared-chat.json")).jsonObject
        .getValue("uploadConsent").jsonObject.getValue("unsupportedReview").jsonPrimitive.content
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

    private fun withDropbox(check: DropboxStoreTest.() -> Unit) {
        val box = DropboxStoreTest()
        try {
            box.check()
        } finally {
            box.leave()
        }
    }

    /** US-83 AC43–44 */
    /** US-83 AC43 */
    @Test fun settingsWaitsForAgree() = withDropbox {
        settingsCard { entry, card ->
            stage.activityRule.scenario.onActivity { activity ->
                activity.setContent { InboxSheets(entry, entry.door == Door.Outside, true) }
            }
            stage.waitUntil(10_000) { entry.door == Door.Question }
            stage.onNodeWithText(card.accept).performScrollTo().performClick()
            stage.waitForIdle()
            stage.onNodeWithText(card.title).assertDoesNotExist()
            assertEquals(Door.Outside, entry.door)
        }
    }

    @Test fun inboxAgree() = answerInbox(true)
    @Test fun inboxNotNow() = answerInbox(false)

    private fun answerInbox(agree: Boolean) = withDropbox {
        answerCard(agree) { entry, card ->
            val quiet = androidx.compose.runtime.mutableStateOf(false)
            stage.activityRule.scenario.onActivity { activity ->
                activity.setContent { InboxSheets(entry, quiet.value, false) }
            }
            stage.onNodeWithText(card.title).assertDoesNotExist()
            stage.runOnIdle { quiet.value = true }
            stage.waitUntil(10_000) { entry.door == Door.Question }
            stage.onNodeWithText(card.title).assertExists()
            for (line in card.paragraphs) stage.onNodeWithText(line).assertExists()
            stage.onNodeWithText(if (agree) card.accept else card.cancel).performScrollTo().performClick()
        }
    }

    /** US-83 AC43 */
    @Test fun anotherSheetClosesThePreparedReview() = withDropbox {
        preparedReview { entry, decline ->
            stage.activityRule.scenario.onActivity { activity ->
                activity.setContent { InboxSheets(entry, false, false) }
            }
            stage.onNodeWithText(decline).assertDoesNotExist()
        }
    }

    @Test fun failedReviewUsesSharedWords() = withDropbox {
        preparedReview { entry, decline ->
            stage.activityRule.scenario.onActivity { activity ->
                activity.setContent { InboxSheets(entry, true, false) }
            }
            find(decline).assertExists()
            checkNotNull(entry.inbox?.review).door.runner.close()
            val words = Json.parseToJsonElement(appText("shared-chat.json")).jsonObject.getValue("words").jsonObject
            val failure = words.getValue("TryAgainLater").jsonPrimitive.content
            stage.waitUntil(10_000) { stage.onAllNodesWithText(failure).fetchSemanticsNodes().isNotEmpty() }
            stage.onNodeWithText(entry.word("close")).performClick()
        }
    }

    @Test fun inboxReviewSurvivesRecreation() = withDropbox {
        rotatingInbox { entry, decline ->
            repeat(2) { turn ->
                if (turn == 1) stage.activityRule.scenario.recreate()
                stage.activityRule.scenario.onActivity { activity ->
                    activity.setContent { InboxSheets(entry, true, false) }
                }
                find(decline).assertIsEnabled()
            }
        }
    }

    @Test fun noInboxControlsByDefault() {
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                InboxNotice()
                InboxSection()
            }
        }
        stage.onAllNodes(hasClickAction() or isToggleable()).assertCountEquals(0)
    }

    @Test fun uploadWaitsForLaunchAndExplainsDisconnect() = withDropbox {
        afterUploadDisconnect { entry ->
            stage.activityRule.scenario.onActivity { activity ->
                activity.setContent { UploadSheet(entry) }
            }
            stage.onNodeWithText(SharedWords.CHANGED).assertIsDisplayed()
        }
    }

    @Test fun menuCannotWithdrawDuringDropboxWrite() = withDropbox {
        duringOriginalWrite { runner ->
            val words = Json.parseToJsonElement(appText("shared-chat.json")).jsonObject.getValue("uploadConsent").jsonObject
            fun word(key: String) = words.getValue(key).jsonPrimitive.content
            val review = Door.Review(runner)
            stage.activityRule.scenario.onActivity { activity ->
                activity.setContent { UploadHeader(::word, review, runner.state.collectAsState().value, {}, {}) }
            }
            stage.onNodeWithText(word("close")).assertIsNotEnabled()
            stage.onNodeWithText(word("menu")).performClick()
            stage.onNodeWithText(word("withdraw")).assertIsNotEnabled()
        }
    }

    /** US-83 AC51 */
    @Test fun backAsksBeforeDiscardingHeldPages() {
        val camera = CameraReportTest()
        try {
            camera.withPage { entry ->
                stage.activityRule.scenario.onActivity { activity ->
                    activity.setContent { UploadSheet(entry) }
                }
                val count = entry.word("pageCount").replace("{count}", "1")
                stage.onNodeWithText(count).assertIsDisplayed()
                com.drstanfield.healthroadmap.engine.instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
                stage.waitUntil(5_000) { entry.door is Door.Discard }
                stage.onNodeWithText(entry.word("keep")).performClick()
                stage.onNodeWithText(count).assertIsDisplayed()
                stage.onNodeWithText(entry.word("close")).performClick()
                stage.onNodeWithText(entry.word("discard")).performClick()
                stage.runOnIdle { assertEquals(Door.Outside, entry.door) }
            }
        } finally {
            camera.leave()
        }
    }

    @Test fun sourceDetailsUS83AC67() {
        val words = Json.parseToJsonElement(appText("shared-chat.json")).jsonObject.getValue("uploadConsent").jsonObject
        fun word(key: String) = words.getValue(key).jsonPrimitive.content
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                Column(Modifier.verticalScroll(rememberScrollState())) { UploadSources(::word, {}, {}, {}, {}) }
            }
        }
        val picture = stage.onNodeWithTag("explanation", useUnmergedTree = true).assertIsDisplayed().fetchSemanticsNode()
        assertEquals(emptyList<Any>(), picture.children)
        assertEquals(false, SemanticsProperties.Text in picture.config)
        assertEquals(false, SemanticsProperties.ContentDescription in picture.config)
        assertEquals(false, SemanticsActions.OnClick in picture.config)
        for (key in listOf("aboutUpload", "filesDetail", "photosDetail", "scanDetail"))
            stage.onNodeWithText(word(key)).performScrollTo().assertIsDisplayed()
    }

    @Test fun menuWithdrawsAtSources() {
        val words = Json.parseToJsonElement(appText("shared-chat.json")).jsonObject.getValue("uploadConsent").jsonObject
        fun word(key: String) = words.getValue(key).jsonPrimitive.content
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent { UploadHeader(::word, Door.Sources, null, { taps.add("close") }, { taps.add("withdraw") }) }
        }
        stage.onNodeWithText(word("close")).assertIsEnabled()
        stage.onNodeWithText(word("menu")).performClick()
        stage.onNodeWithText(word("withdraw")).performClick()
        stage.runOnIdle { assertEquals(listOf("withdraw"), taps) }
    }

    private fun show(page: UploadView = view, sync: SyncControls? = null) {
        stage.activityRule.scenario.onActivity { activity ->
            val controls = ViewModelProvider(activity)[Screen::class.java].controls
            activity.setContent {
                CompositionLocalProvider(LocalSync provides sync, LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    UploadReview(page, controls, "close", { id, change -> taps.add(id + change) },
                        { taps.add("stop") }, { taps.add("retry") }, { taps.add("save"); taps.addAll(it.values) }, { taps.add("finish") },
                        mapOf("letter" to UploadLetterFields("# Body", listOf(ShelfBlock.Heading(1, "Body")))), unsupported)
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

    @Test fun completionIncludesSyncProblemAndMissingOriginal() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val status = CloudStep.Status("problem", problem = buildJsonObject { put("kind", "unreachable") })
        show(view.copy(done = UploadViewDone("complete", unstored = "unstored")), SyncControls("dropbox", words, status, SignInState.None) {})
        find(words.getValue("unreachable"))
        find("unstored")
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

    private val review = view.copy(
        sections = emptyList(), notices = emptyList(), progress = null, sure = null,
        files = UploadViewFiles("files", listOf(
            UploadViewFileRow("other", "unrelated", "status"), UploadViewFileRow("file", "matched", "status"),
        )),
    )
    private val result = UploadViewFitResult("result", "a", "hint", listOf(
        UploadViewFitOption("a", "first"), UploadViewFitOption("b", "second"),
    ))
    private val fit = UploadViewFit("file", "screening", "printed", "explanation", false,
        pickerLine = "choose", screening = UploadViewFitTick(false, false, result))
    private val document = UploadViewDocument("letter", "title", "kind", "dated", true, "k", "2026-01-01")
    private val group = UploadViewDocuments("documents", listOf(document),
        listOf(UploadViewKind("k", "current"), UploadViewKind("new", "different")), "set", "remove")

    @Test fun fitChoices() {
        show(review.copy(fits = listOf(fit)))
        find("matched")
        find("printed")
        find("screening").assertIsOff().performClick()
        find("choose").performClick()
        stage.onNodeWithText("finish").assertIsNotEnabled()
        stage.onNodeWithText("close").performClick()
        find("first").performClick()
        stage.onNodeWithText("second").performClick()
        find("hint")
        find("explanation")
        find("save").assertIsEnabled()
        assertEquals(listOf("""file{"document":{"screening":true}}""", """file{"document":{"result":"b"}}"""), taps)
    }

    @Test fun fitWithoutTick() {
        show(review.copy(fits = listOf(fit.copy(screening = null))))
        find("screening").assert(!hasClickAction())
        find("printed")
        find("explanation")
    }

    @Test fun chosenDayUsesThePhoneFormatUS83AC20() {
        val day = checkNotNull(document.day)
        val undated = UploadViewSection.Undated("file", "missing", "day", "undated", chosen = day)
        show(review.copy(sections = listOf(undated)))
        find("day ${Dates(java.util.Locale.getDefault()).day(day)}")
    }

    @Test fun letterDayAndResultUseItsOwnId() {
        val letter = fit.copy(fileId = "letter", day = document.day, dayLabel = "day")
        val other = document.copy(fileId = "other", title = "other")
        show(review.copy(documents = group.copy(rows = listOf(other, document)), letters = listOf(letter)))
        find("day ${Dates(java.util.Locale.getDefault()).day(document.day!!)}").performClick()
        stage.onNodeWithText("finish").performClick()
        find("first").performClick()
        stage.onNodeWithText("second").performClick()
        assertEquals(listOf("""letter{"document":{"date":"${document.day}"}}""", """letter{"document":{"result":"b"}}"""), taps)
    }

    @Test fun letterTickLockedButDayAvailable() {
        val letter = fit.copy(fileId = "letter", screening = UploadViewFitTick(false, true))
        show(review.copy(documents = group, letters = listOf(letter)))
        find("title")
        find("screening").assertIsNotEnabled()
        find("choose").performClick()
        stage.onNodeWithText("close").performClick()
        find("explanation")
        find("save").assertIsEnabled()
    }

    @Test fun documentChangesAndUnfinishedTitle() {
        show(review.copy(documents = group))
        find("title").performClick()
        find("current").performClick()
        stage.onNodeWithText("different").performClick()
        find("remove").performClick()
        find("Body")
        stage.onNodeWithTag("upload.review").performScrollToNode(hasSetTextAction() and hasText("title"))
        stage.onNode(hasSetTextAction() and hasText("title")).performTextReplacement("edited")
        find("save").performClick()
        assertEquals(listOf("""letter{"document":{"kind":"new"}}""", """letter{"document":{"date":null}}""", "save", "edited"), taps)
    }

    @Test fun undatedDocument() {
        show(review.copy(documents = group.copy(rows = listOf(document.copy(dateKnown = false, day = null)))))
        find("title").performClick()
        find("set").performClick()
        stage.onNodeWithText("finish").assertIsNotEnabled()
        stage.onNodeWithText("close").performClick()
    }

    @Test fun unseenRowsBlockSave() {
        show(review.copy(sections = listOf(UploadViewSection.Unknown("future"))))
        find(unsupported)
        find("save").assertIsNotEnabled()
    }
}
