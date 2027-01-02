package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.Screens
import com.drstanfield.healthroadmap.bridge.*
import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.Eraser
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.Seen
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** US-84. The real transitions with a fake sender and history. */
class ChatScreenTest {
    @get:Rule val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val words = ChatTable(appText("shared-chat.json"))::words
    private val folder by lazy { File(stage.activity.cacheDir, "chat-screen-test") }
    private val row = ChatConversation(UUID.randomUUID().toString(), "Latest", "", "")
    private var rows: List<ChatConversation>? = emptyList()
    private val deleted = Channel<Boolean>(Channel.UNLIMITED)
    private val read = Channel<List<ChatMessage>?>(Channel.UNLIMITED)
    private val write = CompletableDeferred<Boolean>()
    private val replies = Channel<ChatReply>(Channel.UNLIMITED)
    private val asked = mutableListOf<String>()
    private val book = object : ChatBook {
        override val seen: Seen? = null
        override suspend fun take(at: Long, asked: Seen, edits: JsonArray): EditEvent = error("unexpected edits")
        override suspend fun apply(at: Long, writing: ChatEdits.Writing): SaveResult = error("unexpected save")
        override suspend fun list(at: Long) = rows
        override suspend fun messages(at: Long, id: String) = read.receive()
        override suspend fun delete(at: Long, id: String) = deleted.receive().also { ok ->
            if (ok) rows = rows?.filterNot { it.id == id }
        }
        override suspend fun record(at: Long, question: Question, done: ChatReply.Done, streamed: String) = write.await()
    }
    private val model = ChatModel(scope, Eraser { error("unexpected erase") }, book) { question, show ->
        asked += question.message
        var event = replies.receive()
        while (event !is ChatReply.Done && event !is ChatReply.Failed && event != ChatReply.CutOff) {
            show(event)
            event = replies.receive()
        }
        event
    }

    @Test fun aBannerOffersWhatItsStateAllows() {
        val seen = Seen("", 0, "", "", emptyMap())
        val undo = Json.encodeToJsonElement(EngineEdit.serializer(), EngineEdit.ChatUndo(emptyList()))
        val line = ChatEditLine(text = "New line", replaces = "Old line")
        val review = ChatEditReview(listOf(line), seen = JsonArray(emptyList()))
        val change = EngineEdit.ChatEdits("medications", JsonArray(emptyList()), "")
        val shown = mutableStateOf<Banner>(Banner.Updated(ChatEditMedications(listOf(line), undo), seen))
        val sent = mutableListOf<EditEvent>()
        stage.activityRule.scenario.onActivity { it.setContent { RoadmapTheme { EditBanner(shown.value, ChatTable(appText("shared-chat.json")), true) { sent += it } } } }
        fun put(banner: Banner, here: List<String>, gone: List<String>) {
            stage.runOnIdle { shown.value = banner }
            for (key in here) node(key).assertIsDisplayed()
            for (key in gone) node(key).assertDoesNotExist()
        }
        put(shown.value, listOf("updated", "undo", "close"), listOf("save", "notNow", "noUndo"))
        stage.onNodeWithText("New line").assertIsDisplayed()
        stage.onNodeWithText("${words("replaces")} Old line").assertIsDisplayed()
        // US-83 AC29
        assertEquals("Puts your medications back as they were", node("undo").fetchSemanticsNode().config[SemanticsActions.OnClick].label)
        tap("undo")
        assertTrue(sent.single() is Apply)
        put(Banner.Updated(ChatEditMedications(listOf(line), null), seen), listOf("noUndo", "close"), listOf("undo"))
        put(Banner.Review(review, change, seen), listOf("review", "save", "notNow"), listOf("undo", "close"))
        tap("notNow")
        assertTrue(sent.last() is Dismiss)
        put(Banner.Review(review.copy(refusal = "Reason"), change, seen), listOf("close"), listOf("save", "notNow"))
        stage.onNodeWithText("Reason").assertIsDisplayed()
    }

    @After fun close() {
        scope.cancel()
        folder.deleteRecursively()
    }

    private fun node(key: String) = stage.onNodeWithText(words(key))
    private fun tap(key: String) = stage.onNode(hasText(words(key)) and hasClickAction()).performClick()
    private fun waitFor(text: String) = stage.waitUntil(5_000) { stage.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty() }
    private fun type(text: String) = stage.onNode(hasSetTextAction()).performTextReplacement(text)

    private lateinit var consent: ChatConsent

    private fun draw() {
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    RoadmapTheme(dark = true) {
                        ChatTabs(model, consent, activity.kept) { registry ->
                            with(activity) {
                                Screens(this.model, values, firstRun, aboutYou, screenings, supplements, medicines, registry)
                            }
                        }
                    }
                }
            }
        }
    }

    private fun rotate() {
        stage.activityRule.scenario.recreate()
        draw()
        node("chat").assertIsSelected()
    }

    private fun show() {
        folder.deleteRecursively()
        folder.mkdirs()
        consent = ChatConsent(ChatFiles(folder) {})
        draw()
        tap("chat")
        waitFor(words("agree"))
        node("education").assertExists()
        node("sharing").assertExists()
        stage.assertNothingIsCut()
        node("agree").performScrollTo().performClick()
        waitFor(words("intro"))
        stage.assertNothingIsCut()
        assertTrue(asked.isEmpty())
    }

    private fun home() = stage.onNode(hasText("My health") and hasClickAction()).performClick()

    @Test fun openCardSurvivesBothReturns() {
        show()
        home()
        stage.waitUntil(20_000) { stage.onAllNodesWithTag(HEALTH_LIST).fetchSemanticsNodes().isNotEmpty() }
        val health = (stage.activity.model.state.value as HealthState.Shown).health
        val card = health.lines.mapNotNull { it.content as? Content.Card }.last().suggestion
        val list = stage.onNodeWithTag(HEALTH_LIST)
        list.performScrollToNode(hasText(card.title))
        stage.onNodeWithText(card.title).performClick()
        list.performScrollToNode(hasText(card.title))
        waitFor(card.description)
        repeat(2) {
            tap("chat")
            if (it == 1) rotate()
            home()
            stage.onNodeWithText(card.title).assertIsDisplayed()
            waitFor(card.description)
        }
    }

    @Test fun hiddenInThisBuild() {
        assertFalse(BuildConfig.CHAT_ENABLED)
        stage.waitUntil(20_000) { stage.onAllNodes(hasText("My health")).fetchSemanticsNodes().isNotEmpty() }
        node("chat").assertDoesNotExist()
    }

    @Test fun consentDraftAndWithdrawal() {
        show()
        node("chat").assertIsSelected()
        repeat(4) { node("starter$it").assertHasClickAction() }
        node("note").assertExists()
        node("doctor").assertExists()
        stage.onNodeWithContentDescription(words("ask")).assert(hasSetTextAction())
        node("send").assertIsNotEnabled()
        type("   ")
        node("send").assertIsNotEnabled()
        type("x".repeat(ChatLimits.maxChars + 1))
        node("cutNotice").assertExists()
        type("draft")
        home()
        stage.onNode(hasText("My health") and hasClickAction()).assertIsSelected()
        tap("chat")
        stage.onNode(hasSetTextAction() and hasText("draft")).assertExists()
        tap("menu")
        tap("withdraw")
        waitFor(words("agree"))
        node("send").assertDoesNotExist()
        assertTrue(asked.isEmpty())
    }

    @Test fun waitingStreamingRetryAndSave() {
        show()
        node("starter0").performScrollTo().performClick()
        node("thinking").assertExists()
        node("stop").assertHasClickAction()
        node("history").assertIsNotEnabled()
        node("menu").assertIsNotEnabled()
        replies.trySend(ChatReply.Text("preamble"))
        waitFor("preamble")
        replies.trySend(ChatReply.Status("Reading"))
        waitFor("Reading…")
        stage.onNodeWithText("preamble").assertDoesNotExist()
        replies.trySend(ChatReply.Text("partial"))
        replies.trySend(ChatReply.Sources(listOf("Source title")))
        waitFor("Source title")
        node("answering").assertExists()
        replies.trySend(ChatReply.CutOff)
        waitFor(words("retry"))
        node("cut").assertExists()
        stage.onNodeWithText("partial").assertExists()
        tap("retry")
        assertEquals(List(2) { words("starter0") }, asked)
        replies.trySend(ChatReply.Done("Final", false, null))
        waitFor("Final")
        stage.assertNothingIsCut()
        node("stop").assertDoesNotExist()
        node("send").assertIsNotEnabled()
        node("menu").assertIsNotEnabled()
        write.complete(false)
        waitFor(words("unsaved"))
        tap("menu")
        tap("newChat")
        node("intro").assertExists()
        node("unsaved").assertDoesNotExist()
    }

    @Test fun readAboveStreamJumpAndStop() {
        show()
        val literal = "[Question](https://example.org)"
        type("  $literal  ")
        tap("send")
        stage.onNodeWithText(literal).assertExists()
        replies.trySend(ChatReply.Text("Line\n".repeat(300)))
        waitFor(words("answering"))
        node("answering").assertIsDisplayed()
        stage.onNode(hasScrollAction() and hasAnyDescendant(hasText(literal))).performTouchInput { swipeDown() }
        waitFor(words("latest"))
        type("draft")
        fun position() = stage.onNode(hasScrollAction() and hasAnyDescendant(hasText(literal)))
            .fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        val before = position()
        assertTrue(before > 0f)
        rotate()
        stage.onNode(hasSetTextAction() and hasText("draft")).assertExists()
        assertEquals(before, position(), 1f)
        type("")
        replies.trySend(ChatReply.Text("End"))
        node("latest").assertHasClickAction().performClick()
        node("answering").assertIsDisplayed()
        stage.onNode(hasScrollAction() and hasAnyDescendant(hasText(literal))).performTouchInput { swipeDown() }
        waitFor(words("latest"))
        tap("stop")
        node("latest").assertDoesNotExist()
        stage.onNode(hasSetTextAction() and hasText(literal)).assertExists()
        node("intro").assertExists()
    }

    @Test fun historyKeepsTheEngineOrder() {
        show()
        val older = row.copy(id = UUID.randomUUID().toString(), title = "Older")
        rows = listOf(row, older)
        tap("history")
        fun top(title: String) = stage.onNodeWithText(title).fetchSemanticsNode().positionInRoot.y
        stage.assertNothingIsCut()
        assertTrue(top(row.title) < top(older.title))
    }

    @Test fun historyAndReadFailures() {
        show()
        tap("history")
        node("empty").assertExists()
        tap("done")
        rows = null
        tap("history")
        node("unavailable").assertExists()
        tap("done")
        rows = listOf(row)
        tap("history")
        deleted.trySend(false)
        node("delete").assertDoesNotExist()
        stage.onNodeWithText(row.title).performTouchInput { swipeLeft() }
        waitFor(words("kept"))
        node("kept").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion))
        stage.onNodeWithText(row.title).performClick()
        stage.onNodeWithText("Loading").assertExists()
        type("draft")
        node("send").assertIsNotEnabled()
        read.trySend(null)
        waitFor(words("openFailed"))
        node("send").assertIsNotEnabled()
        node("newChat").assertHasClickAction()
        tap("retry")
        read.trySend(listOf(ChatMessage("a", "assistant", "Earlier", "")))
        waitFor("Earlier")
        node("send").assertIsEnabled()
        tap("history")
        deleted.trySend(true)
        val actions = stage.onNodeWithText(row.title).fetchSemanticsNode().config[SemanticsActions.CustomActions]
        stage.runOnIdle { assertTrue(actions.single { it.label == "${words("delete")} ${row.title}" }.action()) }
        waitFor(words("empty"))
        tap("done")
        node("intro").assertExists()
        stage.onNodeWithText("Earlier").assertDoesNotExist()
    }
}
