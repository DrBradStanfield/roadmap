package com.drstanfield.healthroadmap.ui

import android.app.Activity
import android.app.PendingIntent
import android.content.Intent
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.compose.setContent
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.Density
import androidx.core.app.ActivityOptionsCompat
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.CloudStep.Status
import com.drstanfield.healthroadmap.cloud.Authorization
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.GoogleAuthorization
import com.drstanfield.healthroadmap.cloud.OneDriveRecord
import com.drstanfield.healthroadmap.cloud.SignInFailure
import com.drstanfield.healthroadmap.cloud.SignInStage
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.PromptHistory
import com.drstanfield.healthroadmap.onboarding.PromptRules
import com.drstanfield.healthroadmap.record.Disconnect
import com.drstanfield.healthroadmap.record.Erase
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.values.Values
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Rule
import org.junit.Test

/** US-83 AC6. Check what the accessibility tree offers, at twice the text size. */
class SyncPageTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    // US-83 AC60
    @Test fun previousCloudOnSettingsAndDelete() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val shared = com.drstanfield.healthroadmap.health.QuestionWords.read(appText("shared-constants.json"))
        val deleting = mutableStateOf(false)
        val earlier = mutableStateOf("google-drive")
        stage.activityRule.scenario.onActivity {
            it.setContent {
                val sync = SyncControls("dropbox", words, Status("onPhone"), SignInState.None, earlier = earlier.value) {}
                CompositionLocalProvider(LocalSync provides sync) {
                    RoadmapTheme {
                        if (deleting.value) DeletePage(EraseControls(Erase.Idle, shared) {}) {}
                        else SettingsList(shared, null, true, {}) {}
                    }
                }
            }
        }
        for (provider in listOf("Google Drive", "Dropbox")) {
            stage.onNodeWithText("earlier stays in your $provider", substring = true).assertExists()
            deleting.value = true
            stage.onNodeWithText("If you connect $provider again", substring = true).assertExists()
            earlier.value = "dropbox"
            deleting.value = false
        }
    }

    /** US-83 AC23 */
    @Test fun recreationKeepsTheSpentOfferUntilDismissal() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val rules = PromptRules(words)
        val sync = SyncControls("dropbox", words, Status("onPhone"), SignInState.None) {}
        val history = mutableStateOf(PromptHistory(saves = rules.saves))
        val scenario = stage.activityRule.scenario
        fun show() {
            scenario.onActivity { activity ->
                activity.setContent {
                    CompositionLocalProvider(LocalSaveableStateRegistry provides activity.kept) {
                        Invitations(history.value, rules, Moment(true, true, false), sync, { before, spent ->
                            check(!before.offered)
                            history.value = spent
                            true
                        })
                    }
                }
            }
            stage.mainClock.advanceTimeBy((rules.backupSeconds + 1) * 1000)
        }
        show()
        stage.onNodeWithText(words.getValue("backupTitle")).assertExists()
        scenario.recreate()
        show()
        stage.onNodeWithText(words.getValue("notNow")).performScrollTo().performClick()
        stage.onNodeWithText(words.getValue("backupTitle")).assertDoesNotExist()
        scenario.recreate()
        show()
        stage.onNodeWithText(words.getValue("backupTitle")).assertDoesNotExist()
    }

    /** US-83 AC28, AC29 */
    @Test fun pageWordsAreSharedAcrossCallSites() {
        stage.activityRule.scenario.onActivity {
            it.setContent {
                RoadmapTheme {
                    val first = pageWords()
                    val second = pageWords()
                    assertSame(first, second)
                }
            }
        }
        stage.waitForIdle()
    }

    // US-83 AC63
    @Test fun noPresenterLeavesTheVersionUnclaimed() {
        val rules = PromptRules(3, 1, 1, 1)
        val due = PromptHistory(offered = true, days = setOf("a"))
        var claims = 0
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                Invitations(due, rules, Moment(true, false, true), null, { _, _ -> claims++; true })
            }
        }
        stage.mainClock.advanceTimeBy(3000)
        stage.runOnIdle { assertEquals(0, claims) }
    }

    /** US-83 AC23 */
    @Test fun backupThenReviewOnTheUncoveredPlan() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val rules = PromptRules(words)
        val events = mutableListOf<SyncEvent>()
        val sync = SyncControls("dropbox", words, Status("onPhone"), SignInState.None) { events += it }
        val history = mutableStateOf(PromptHistory(2, days = setOf("a", "b")))
        var reviews = 0
        stage.activityRule.scenario.onActivity {
            it.setContent {
                Invitations(history.value, rules, Moment(true, true, true), sync, { _, spent ->
                    history.value = spent
                    true
                }) { reviews++ }
            }
        }
        stage.mainClock.advanceTimeBy(3000)
        stage.onNodeWithText(words.getValue("backupTitle")).assertDoesNotExist()
        stage.runOnIdle { history.value = history.value.changed("c", true, rules) }
        stage.mainClock.advanceTimeBy(3500)
        stage.onNodeWithText(words.getValue("backupTitle")).assertExists()
        stage.onNodeWithText(words.getValue("notNow")).assertExists()
        stage.runOnIdle { assertEquals(0, reviews) }
        stage.onNodeWithText(words.getValue("backUp")).performScrollTo().performClick()
        stage.mainClock.advanceTimeBy(5000)
        stage.onNodeWithText(words.getValue("backupTitle")).assertDoesNotExist()
        stage.runOnIdle {
            assertEquals(listOf(SyncEvent.Open), events)
            assertEquals(1, reviews)
        }
    }

    /** US-83 AC21 */
    @Test fun consentSurvivesRecompositionAndRejectsAnOldResult() {
        val folder = SignInStage("ConsentTest")
        val google = OneDriveRecord("")
        val drive = checkNotNull(Dropbox(RecordFile(folder.folder), google, "ConsentTest", google).drive)
        val launches = mutableListOf<Int>()
        val owner = object : ActivityResultRegistryOwner {
            override val activityResultRegistry = object : ActivityResultRegistry() {
                override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                    launches += requestCode
                }
            }
        }
        val showing = mutableStateOf(true)
        val activity = stage.activity
        google.ask = { Authorization.Consent {
            checkNotNull(PendingIntent.getActivity(activity, 0, Intent(activity, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)).intentSender
        } }
        try {
            runBlocking { drive.begin() }
            stage.activityRule.scenario.onActivity {
                it.setContent {
                    CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) {
                        if (showing.value) DriveConsent(drive, drive.state.collectAsState().value) { consent, data ->
                            runBlocking { drive.returned(consent, data) }
                        }
                    }
                }
            }
            stage.waitForIdle()
            showing.value = false
            stage.waitForIdle()
            showing.value = true
            stage.waitForIdle()
            assertEquals(1, launches.size)
            runBlocking { drive.begin() }
            stage.waitForIdle()
            assertEquals(2, launches.size)
            stage.runOnIdle {
                owner.activityResultRegistry.dispatchResult(launches.first(), Activity.RESULT_OK, Intent())
                assertEquals(true, drive.state.value is SignInState.Launched)
                owner.activityResultRegistry.dispatchResult(launches.last(), Activity.RESULT_CANCELED, null)
                assertEquals(SignInState.Failed(SignInFailure.DECLINED), drive.state.value)
            }
        } finally {
            folder.leave()
        }
    }

    private fun withDrive(dropbox: Boolean, test: suspend (RecordModel, OneDriveRecord) -> Unit) = runBlocking {
        val files = StoreStage("SyncHostTest")
        files.record.writeText(StoreStage.sample)
        val remote = OneDriveRecord(StoreStage.sample)
        val google = object : GoogleAuthorization by remote {
            override fun available() = false
        }
        val box = Dropbox(RecordFile(files.folder), remote, "SyncHostTest", google, dropbox)
        val app = stage.activity.application
        lateinit var host: EngineHost
        val store = RecordStore(box) { ports -> EngineHost.open(app.assets, ports).also { host = it } }
        try {
            withTimeout(30000) { store.syncStatus.first { it.status == "onPhone" } }
            val model = stage.runOnIdle { RecordModel(app, store) }
            test(model, remote)
        } finally {
            stage.activityRule.scenario.onActivity { it.setContent {} }
            host.close()
            files.clear()
        }
    }

    private suspend fun connect(store: RecordStore) = withTimeout(30000) {
        val drive = checkNotNull(store.drive)
        store.beginSignIn(drive.provider)
        val consent = drive.state.first { it is SignInState.Consent } as SignInState.Consent
        drive.returned(consent, Intent())
        store.syncStatus.first { it.status == "synced" }
    }

    @Test fun openingCloudKeepsTheScrolledOpenCardUS83AC59() = withDrive(true) { model, _ ->
        val record = model.store.opened()
        check(record.session == null)
        val health = record.health
        val card = health.lines.mapNotNull { it.content as? Content.Card }.last().suggestion
        val words = model.words
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalRefresh provides model) {
                    RoadmapTheme {
                        RoadmapApp(HealthState.Shown(health), model.tints, ValueControls(Values.Idle(), words) {},
                            EraseControls(Erase.Idle, words) {}, ScreeningControls(Screenings.Idle(), words) {},
                            SupplementControls(Supplements.Idle(), words, null), MedicineControls(Medicines.Idle, words, null),
                            { null }, {}) {}
                    }
                }
            }
        }
        val list = stage.onNodeWithTag(HEALTH_LIST)
        list.performScrollToNode(hasText(card.title))
        stage.onNodeWithText(card.title).performClick()
        list.performScrollToNode(hasText(card.title))
        stage.onNodeWithText(card.description).assertExists()
        val before = stage.onNodeWithText(card.title).assertIsDisplayed().fetchSemanticsNode().positionInRoot
        connect(model.store)
        check(model.store.opened().session != null)
        stage.onNodeWithText(card.description).assertExists()
        assertEquals(before, stage.onNodeWithText(card.title).assertIsDisplayed().fetchSemanticsNode().positionInRoot)
    }

    private fun showSync(model: RecordModel) {
        stage.activityRule.scenario.onActivity { activity ->
            model.sync(SyncEvent.Open)
            activity.setContent { RoadmapTheme { SyncHost(model, FirstRun.Done) { SyncButton() } } }
        }
    }

    @Test fun hostHidesDriveWhenGoogleIsUnavailableUS83AC61() = withDrive(true) { model, _ ->
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        showSync(model)
        stage.onNodeWithText(words.getValue("connect")).assertIsEnabled()
        stage.onNodeWithText(words.getValue("google-drive.connect")).assertDoesNotExist()
    }

    @Test fun driveOnlyKeepsDisconnectNoticeUntilBackUS83AC61() = withDrive(false) { model, remote ->
        connect(model.store)
        remote.before = { HttpReply.Unreached(-1009) }
        showSync(model)
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        stage.onNodeWithText(words.getValue("google-drive.disconnect")).performScrollTo().performClick()
        stage.waitUntil(30000) { model.sheet is SyncSheet.Question }
        stage.runOnIdle { model.sync(SyncEvent.Confirm((model.sheet as SyncSheet.Question).prompt)) }
        stage.waitUntil(30000) { model.sheet is SyncSheet.NothingCopied }
        val notice = words["google-drive.nothingCopied"] ?: words.getValue("nothingCopied")
        stage.onNodeWithText(notice).assertIsDisplayed()
        stage.onNodeWithContentDescription(SharedWords.BACK).performClick()
        stage.onNodeWithText(notice).assertDoesNotExist()
        stage.runOnIdle { assertEquals(SyncSheet.Closed, model.sheet) }
    }

    // US-83 AC61
    @Test fun missingPlayServicesKeepsDisconnectOnlyForDrive() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val linked = mutableStateOf(false)
        val onlyDrive = mutableStateOf(false)
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                RoadmapTheme {
                    val status = if (linked.value) Status("problem", problem = buildJsonObject { put("kind", "sign-in") }) else Status("onPhone")
                    val choices = if (onlyDrive.value) listOf("google-drive") else listOf("dropbox", "google-drive")
                    val sync = SyncControls(choices.first(), words, status, SignInState.None, choices, unavailable = "google-drive") {}
                    if (sync.canOffer) SyncPage(sync, SyncSheet.Page, {}) {}
                    else CompositionLocalProvider(LocalSync provides sync) { SyncButton() }
                }
            }
        }
        stage.onNodeWithText(words.getValue("connect")).assertIsEnabled()
        stage.onNodeWithText(words.getValue("google-drive.connect")).assertDoesNotExist()
        onlyDrive.value = true
        stage.onNodeWithText(words.getValue("title")).assertDoesNotExist()
        linked.value = true
        stage.onNodeWithText(words.getValue("google-drive.again")).assertDoesNotExist()
        stage.onNodeWithText(words.getValue("google-drive.disconnect")).assertIsEnabled()
    }

    @Test fun enabledClouds() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val choices = mutableStateOf(listOf("dropbox", "google-drive"))
        val signIn = mutableStateOf<SignInState>(SignInState.None)
        val selected = mutableListOf<String>()
        val status = mutableStateOf(Status("onPhone"))
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                RoadmapTheme {
                    val sync = SyncControls(choices.value.first(), words, status.value, signIn.value, choices.value, "hint") {}
                    SyncPage(sync, SyncSheet.Page, {}) { selected += it }
                }
            }
        }
        fun row(key: String) = stage.onNodeWithText(words.getValue(key))
        row("both.invite").assertExists()
        row(if (BuildConfig.UPLOADS_ENABLED) "both.consentUploads" else "both.consent").assertExists()
        row("connect").performScrollTo().performClick()
        row("google-drive.connect").performScrollTo().performClick()
        assertEquals(choices.value, selected)
        choices.value = listOf("google-drive")
        row("connect").assertDoesNotExist()
        row("google-drive.invite").assertExists()
        status.value = Status("synced")
        row("google-drive.synced").assertExists()
        row("google-drive.folder").assertExists()
        stage.onNodeWithText("hint").assertExists()
        signIn.value = SignInState.Launched(SignInState.Consent({ error("unused") }, 1))
        status.value = Status("problem", problem = buildJsonObject { put("kind", "sign-in") })
        row("google-drive.again").assertIsEnabled()
        row("google-drive.disconnect").assertIsEnabled()
        signIn.value = SignInState.Exchanging(1)
        row("google-drive.disconnect").assertIsNotEnabled()
    }

    @Test
    fun page() {
        val words = Json.decodeFromString<Map<String, String>>(appText("sync-page.json"))
        val status = mutableStateOf(Status("onPhone"))
        val sheet = mutableStateOf<SyncSheet>(SyncSheet.Connect)
        var connects = 0
        val erase = mutableStateOf<Erase>(Erase.Idle)
        var presses = 0
        val events = mutableListOf<SyncEvent>()
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 2f)) {
                    RoadmapTheme {
                        val sync = SyncControls("dropbox", words, status.value, SignInState.None) { events += it }
                        SyncPage(sync, sheet.value, { presses++ }, erase.value) { assertEquals("dropbox", it); connects++ }
                    }
                }
            }
        }
        fun row(key: String) = stage.onNodeWithText(words.getValue(key))
        row("record").assertExists()
        stage.onNodeWithContentDescription(words.getValue("picture")).assertExists()
        row("connect").performScrollTo().performClick()
        assertEquals(1, connects)
        sheet.value = SyncSheet.ConnectFailed(words.getValue("failed"))
        row("record").assertExists()
        row("failed").assertExists()
        row("connect").performScrollTo().performClick()
        assertEquals(2, connects)
        sheet.value = SyncSheet.Page
        row("invite").assertExists()
        stage.assertNothingIsCut()
        for (key in listOf("connecting", "saving", "synced", "disconnecting")) {
            status.value = Status(key)
            row(key).assertExists()
            // US-83 AC6
            if (key == "disconnecting") row("disconnect").assertIsNotEnabled() else row("disconnect").assertIsEnabled()
            if (key == "synced") row("now").performScrollTo().performClick() else row("now").assertIsNotEnabled()
            stage.assertNothingIsCut()
        }
        assertEquals(1, presses)
        status.value = Status("saving")
        erase.value = Erase.Erasing
        row("disconnect").assertIsNotEnabled()
        erase.value = Erase.Idle
        for (reason in listOf("sign-in", "too-new", "storage-full", "unreachable", "busy")) {
            status.value = Status("problem", problem = buildJsonObject { put("kind", reason) })
            row(reason).assertExists()
            if (reason == "sign-in") row("again").assertIsEnabled()
            stage.assertNothingIsCut()
        }
        status.value = Status("synced")
        row("disconnect").performScrollTo().performClick()
        assertEquals(SyncEvent.Leave, events.single())
        val prompt = Disconnect.Question(1, CloudStep.Leave("state", "confirm"))
        sheet.value = SyncSheet.Question(prompt)
        status.value = Status("saving")
        row("yes").assertIsEnabled()
        row("question").assertExists()
        row("stays").assertExists()
        row("cancel").performScrollTo().performClick()
        assertEquals(SyncEvent.Open, events.last())
        row("yes").performScrollTo().performClick()
        assertEquals(SyncEvent.Confirm(prompt), events.last())
        stage.assertNothingIsCut()
        // US-83 AC55
        sheet.value = SyncSheet.Connect
        for (reason in listOf("too-new", "storage-full", "unreachable", "busy")) {
            status.value = Status("problem", problem = buildJsonObject { put("kind", reason) })
            row(if (reason == "unreachable") "failed" else reason).assertExists()
        }
        status.value = Status("problem", problem = buildJsonObject { put("kind", "sign-in") })
        row("sign-in").assertExists()
        row("again").assertIsEnabled()
        row("retry").assertIsEnabled()
        row("disconnect").performScrollTo().performClick()
        assertEquals(SyncEvent.Leave, events.last())
        sheet.value = SyncSheet.RecoveryQuestion(prompt)
        row("question").assertExists()
        row("stays").assertDoesNotExist()
        row("cancel").performScrollTo().performClick()
        assertEquals(SyncEvent.Existing, events.last())
        row("yes").performScrollTo().performClick()
        assertEquals(SyncEvent.Confirm(prompt), events.last())
        status.value = Status("synced")
        sheet.value = SyncSheet.Unsent
        row("unsent").assertExists()
        sheet.value = SyncSheet.DisconnectFailed
        row("disconnectFailed").assertExists()
        status.value = Status("onPhone")
        sheet.value = SyncSheet.Refused("different-record")
        stage.onNodeWithText("different-record").assertExists()
        stage.assertNothingIsCut()
    }
}
