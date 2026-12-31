package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.setContent
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.unit.Density
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.ChatConversation
import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.Eraser
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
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

    @After fun close() {
        scope.cancel()
        folder.deleteRecursively()
    }

    private fun node(key: String) = stage.onNodeWithText(words(key))
    private fun tap(key: String) = stage.onNode(hasText(words(key)) and hasClickAction()).performClick()
    private fun waitFor(text: String) = stage.waitUntil(5_000) { stage.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty() }
    private fun type(text: String) = stage.onNode(hasSetTextAction()).performTextReplacement(text)

    private fun show() {
        folder.deleteRecursively()
        folder.mkdirs()
        val consent = ChatConsent(ChatFiles(folder) {})
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    RoadmapTheme(dark = true) { ChatTabs(model, consent) { Text("Home") } }
                }
            }
        }
        tap("chat")
        waitFor(words("agree"))
        node("education").assertExists()
        node("sharing").assertExists()
        stage.assertNothingIsCut()
        node("agree").performScrollTo().performClick()
        waitFor(words("intro"))
        assertTrue(asked.isEmpty())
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
        stage.onNodeWithText("My health").performClick()
        stage.onNodeWithText("Home").assertExists()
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
        replies.trySend(ChatReply.Text("Line\n".repeat(60)))
        waitFor(words("answering"))
        node("answering").assertIsDisplayed()
        stage.onNode(hasScrollAction() and hasAnyDescendant(hasText(literal))).performTouchInput { swipeDown() }
        waitFor(words("latest"))
        replies.trySend(ChatReply.Text("End"))
        node("latest").assertHasClickAction().performClick()
        node("answering").assertIsDisplayed()
        tap("stop")
        stage.onNode(hasSetTextAction() and hasText(literal)).assertExists()
        node("intro").assertExists()
    }

    @Test fun historyKeepsTheEngineOrder() {
        show()
        val older = row.copy(id = UUID.randomUUID().toString(), title = "Older")
        rows = listOf(row, older)
        tap("history")
        fun top(title: String) = stage.onNodeWithText(title).fetchSemanticsNode().positionInRoot.y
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
        tap("delete")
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
        tap("delete")
        waitFor(words("empty"))
        tap("done")
        node("intro").assertExists()
        stage.onNodeWithText("Earlier").assertDoesNotExist()
    }
}
