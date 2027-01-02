package com.drstanfield.healthroadmap.ui

import android.app.Activity
import android.app.PendingIntent
import android.content.Intent
import android.net.ConnectivityManager
import androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.DriveActivity
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.cloud.Authorization
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.NetworkEvent
import com.drstanfield.healthroadmap.cloud.NetworkReturn
import com.drstanfield.healthroadmap.cloud.DAYS
import com.drstanfield.healthroadmap.cloud.OneDriveRecord
import com.drstanfield.healthroadmap.cloud.SignInFailure
import com.drstanfield.healthroadmap.cloud.SignInStage
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.recordDeleted
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain

/** US-83 AC21 */
class DriveActivityTest {
    private val context = instrumentation.targetContext
    private val intent = Intent(context, DriveActivity::class.java)
    private val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(intent), ::activityOf)
    private val scenario get() = stage.activityRule.scenario
    private val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
    private val google = OneDriveRecord(appText("sample-record.json"))
    private val launches = CopyOnWriteArrayList<Int>()
    private val hosts = CopyOnWriteArrayList<EngineHost>()
    private val callbacks = mutableListOf<String>()
    private lateinit var box: Dropbox
    private val drive get() = checkNotNull(box.drive)
    private val consent = Authorization.Consent {
        checkNotNull(PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)).intentSender
    }

    private val phone = object : ExternalResource() {
        private val folder = SignInStage("DriveActivityTest")

        override fun before() {
            google.ask = { consent }
            DriveActivity.launch = { launches.add(it) }
            DriveActivity.open = {
                box = Dropbox(RecordFile(folder.folder), google, "DriveActivityTest", google)
                RecordStore(box.providers, network = { online ->
                    object : NetworkReturn(online) {
                        override fun register(manager: ConnectivityManager) = NetworkEvent.Start.also { callbacks += "start" }
                        override fun unregister(manager: ConnectivityManager) { callbacks += "stop" }
                    }
                }) { ports -> EngineHost.open(context.assets, ports).also { hosts += it } }
            }
        }

        override fun after() {
            DriveActivity.open = { error("No store") }
            DriveActivity.launch = {}
            hosts.forEach { it.close() }
            folder.leave()
        }
    }

    @get:Rule val rules: RuleChain = RuleChain.outerRule(phone).around(stage)

    private fun row(key: String) = stage.onNodeWithText(words.getValue(key))

    private fun waitFor(key: String) {
        stage.waitUntil(20_000) { stage.onAllNodesWithText(words.getValue(key)).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun connect() {
        waitFor("existing")
        row("existing").performClick()
        row("google-drive.connect").performScrollTo().performClick()
    }

    private fun launched(): Int {
        connect()
        stage.waitUntil(20_000) { launches.size == 1 }
        return launches.single()
    }

    @Test fun syncHasOneSpokenPictureUS83AC67() {
        waitFor("existing")
        row("existing").performClick()
        stage.onNodeWithContentDescription(words.getValue("both.picture")).performScrollTo().assertIsDisplayed()
        stage.onNodeWithTag("explanation", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test fun deleteEmptiesDriveDaysUS83AC68() {
        google.copies[DAYS] = """{"schemaVersion":1,"meta":{"lamport":1,"eraseEpoch":0,"erasedAt":null},
            "sharing":{"on":true,"generation":1,"floor":0,"writer":"source","from":null},
            "days":{"2026-10-20":{"g":1,"w":"source","n":1,"at":"2026-10-20T00:00:00Z"}}}"""
        fun days() = Json.parseToJsonElement(google.copies.getValue(DAYS)).jsonObject.getValue("days").jsonObject
        val code = launched()
        scenario.onActivity { it.activityResultRegistry.dispatchResult(code, Activity.RESULT_OK, Intent()) }
        val store = stage.activity.model.store
        stage.waitUntil(20_000) { store.latestSync?.answer?.status == "synced" }
        assertTrue(box.files.link() is Link.Connected)
        google.ask = { google.returned(Intent()) }
        assertEquals(1, days().size)
        assertTrue(runBlocking { store.erases() }.recordDeleted)
        assertTrue(days().isEmpty())
    }

    @Test fun anotherTapCannotReplaceTheLiveGooglePageUS83AC21() {
        val code = launched()
        val current = drive.state.value
        val store = stage.activity.model.store
        runBlocking { store.beginSignIn(drive.provider) }
        stage.waitForIdle()
        assertEquals(current, drive.state.value)
        assertEquals(listOf(code), launches.toList())
    }

    @Test fun recreationWithANewModelReadsTheAnswerOnce() {
        val code = launched()
        scenario.onActivity { (it as DriveActivity).afterSave = { it.viewModelStore.clear() } }
        val store = stage.activity.model.store
        DriveActivity.open = { store }
        stage.activityRule.scenario.recreate()
        waitFor("record")
        scenario.onActivity { assertTrue(it.activityResultRegistry.dispatchResult(code, Activity.RESULT_CANCELED, Intent())) }
        stage.waitUntil(20_000) { store.latestSync?.answer?.status == "synced" }
        assertEquals(listOf(code), launches)
        assertEquals(1, google.hints.size)
        assertTrue(box.files.link() is Link.Connected)
    }

    @Test fun freshStoreConsumesTheStaleKeyWithoutConnecting() {
        val code = launched()
        val old = (drive.state.value as SignInState.Launched).consent.resultKey
        scenario.onActivity { (it as DriveActivity).afterSave = { it.viewModelStore.clear() } }
        scenario.recreate()
        waitFor("record")
        row("google-drive.connect").performScrollTo().performClick()
        stage.waitUntil(20_000) { launches.size == 2 }
        val current = drive.state.value
        scenario.onActivity {
            assertTrue(it.activityResultRegistry.dispatchResult(code, Activity.RESULT_OK, Intent()))
            it.activityResultRegistry.register(old, StartIntentSenderForResult()) { error("Unconsumed answer") }.unregister()
        }
        assertEquals(current, drive.state.value)
        assertEquals(Link.None, box.files.link())
    }

    @Test fun missingAnswerAllowsRetryAndCancellationIsSilent() {
        waitFor("existing")
        scenario.onActivity { it.model.sync(SyncEvent.Open) }
        row("google-drive.connect").performScrollTo().performClick()
        stage.waitUntil(20_000) { launches.size == 1 }
        val code = launches.single()
        row("google-drive.connect").assertIsEnabled().performScrollTo().performClick()
        stage.waitUntil(20_000) { launches.size == 2 }
        scenario.onActivity {
            it.activityResultRegistry.dispatchResult(code, Activity.RESULT_OK, Intent())
            it.activityResultRegistry.dispatchResult(launches.last(), Activity.RESULT_CANCELED, null)
        }
        stage.waitUntil(20_000) { drive.state.value == SignInState.Failed(SignInFailure.DECLINED) }
        row("title").assertExists()
        row("google-drive.failed").assertDoesNotExist()
        row("failed").assertDoesNotExist()
        row("google-drive.connect").assertIsEnabled()
        assertEquals(Link.None, box.files.link())
    }

    @Test fun closingSyncWithNoAnswerDiscardsTheLaunch() {
        waitFor("existing")
        scenario.onActivity { it.model.sync(SyncEvent.Open) }
        row("google-drive.connect").performScrollTo().performClick()
        stage.waitUntil(20_000) { launches.size == 1 }
        scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        assertEquals(SignInState.None, drive.state.value)
        row("existing").assertIsEnabled()
    }

    @Test fun missingDataWithoutCancellationIsAFailure() {
        val code = launched()
        scenario.onActivity { it.activityResultRegistry.dispatchResult(code, Activity.RESULT_OK, null) }
        waitFor("google-drive.failed")
        assertEquals(SignInState.Failed(SignInFailure.OTHER), drive.state.value)
    }

    @Test fun launchFailureShowsTheExistingWords() {
        DriveActivity.launch = { error("Cannot launch") }
        connect()
        stage.waitUntil(20_000) { drive.state.value == SignInState.Failed(SignInFailure.OTHER) }
        row("google-drive.failed").assertExists()
    }

    @Test fun closingWhileAskingLeavesWelcomeReady() {
        val answer = CompletableDeferred<Authorization>()
        google.ask = { answer.await() }
        connect()
        stage.waitUntil(20_000) { google.hints.isNotEmpty() }
        scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        answer.complete(consent)
        stage.waitUntil(20_000) { drive.state.value == SignInState.None }
        stage.onNodeWithText(stage.activity.model.words.welcomeWords.start).assertIsEnabled()
        row("existing").performClick()
        stage.waitForIdle()
        assertTrue(launches.isEmpty())
    }

    @Test fun onlyTheLastStopUnregistersTheNetwork() {
        waitFor("existing")
        assertEquals(listOf("start"), callbacks)
        val activity = stage.activity
        val network = activity.model.store.network
        scenario.onActivity { network.onStart(it) }
        scenario.moveToState(Lifecycle.State.CREATED)
        assertEquals(listOf("start"), callbacks)
        instrumentation.runOnMainSync { network.onStop(activity) }
        assertEquals(listOf("start", "stop"), callbacks)
    }
}
