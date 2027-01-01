package com.drstanfield.healthroadmap.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import android.view.KeyEvent
import androidx.activity.compose.setContent
import androidx.compose.runtime.saveable.SaveableStateRegistry
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.Screens
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.activityOf
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.medicines.MedicinesModel
import com.drstanfield.healthroadmap.onboarding.AboutYouModel
import com.drstanfield.healthroadmap.onboarding.FirstRunModel
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.question
import com.drstanfield.healthroadmap.onboarding.rests
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.settled
import com.drstanfield.healthroadmap.reminders.Reminders
import com.drstanfield.healthroadmap.screenings.ScreeningsModel
import com.drstanfield.healthroadmap.supplements.SupplementsModel
import com.drstanfield.healthroadmap.values.ValuesModel
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule

internal const val MAYBE_SAVED = "This phone could not confirm that this was saved. Check it before you try again."
internal const val DELETED = "Your health record and reminders are deleted."
internal const val NOT_CONFIRMED = "Your record looks empty, but the app could not confirm the deletion. Try again."
internal const val NOT_SAVED = "Your health record was not deleted: the erase could not be saved. Try again."
internal const val NOT_READ = "Your record on this phone could not be read, so nothing was deleted. Deleting the app removes everything it keeps on this phone."
internal const val DAMAGED = "This app can't read your record. Deleting it from this phone can't be undone."

/** The app's screens over a record of the test's own, in the app's own window. */
abstract class DeletePages {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)
    internal val files = StoreStage("delete-everything")
    internal lateinit var store: RecordStore

    /** What one activity holds. */
    internal inner class Held {
        val record = RecordModel(stage.activity.application, store)
        val values = ValuesModel(store)
        val firstRun = FirstRunModel(store)
        val aboutYou = AboutYouModel(store)
        val screenings = ScreeningsModel(store)
        val supplements = SupplementsModel(store)
        val medicines = MedicinesModel(store)
    }

    internal lateinit var held: Held

    @After
    fun leave() {
        files.clear()
    }

    protected fun show(record: ByteArray = StoreStage.sample.encodeToByteArray(), dark: Boolean = false, reminders: Reminders? = null) {
        files.record.writeBytes(record)
        store = RecordStore(RecordFile(files.folder, files.disk), reminders) { StoreStage.engine }
        runBlocking { store.settled() }
        held = onMain { Held() }
        draw(dark)
    }

    protected val touches = mutableListOf<HapticFeedbackType>()
    private val touch = object : HapticFeedback {
        override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
            touches.add(hapticFeedbackType)
        }
    }

    protected fun draw(dark: Boolean = false) {
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                CompositionLocalProvider(LocalHapticFeedback provides touch) {
                    RoadmapTheme(dark) { held.run { Screens(this.record, values, firstRun, aboutYou, screenings, supplements, medicines, SaveableStateRegistry(emptyMap()) { true }) } }
                }
            }
        }
        stage.waitForIdle()
    }

    protected fun count(what: SemanticsMatcher) = stage.onAllNodes(what).fetchSemanticsNodes().size
    protected fun waitFor(words: String) = stage.waitUntil(20_000) { count(hasText(words)) > 0 }
    protected fun tap(words: String) = stage.onNode(hasText(words) and hasClickAction()).performScrollTo().performClick()
    /** In the window in front. */
    protected fun tapInDialog(words: String) = stage.onAllNodes(hasText(words) and hasClickAction() and hasAnyAncestor(isDialog())).onLast().performClick()

    /** From the menu that is open. The row that opened it can hold the same words, and comes first. */
    protected fun pick(words: String) {
        val choices = stage.onAllNodes(hasText(words) and hasClickAction())
        stage.waitUntil(20_000) { count(isPopup()) > 0 && choices.fetchSemanticsNodes().isNotEmpty() }
        choices[choices.fetchSemanticsNodes().size - 1].performClick()
        stage.waitForIdle()
    }

    protected fun goBack() = instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)

    protected fun openDelete() {
        waitFor("My health")
        stage.onNodeWithContentDescription("Settings").performClick()
        waitFor("Birth year")
        tap("Delete all my data")
        waitFor("This deletes your health record and reminders on this phone.")
    }

    protected fun askTwice() {
        tap("Delete everything")
        waitFor("This cannot be undone.")
        tapInDialog("Delete everything")
    }

    protected fun assertAsksTheFirstQuestionEmpty() {
        waitFor("What is your sex?")
        held.firstRun.rests()
        assertEquals(null, held.firstRun.question.draft.sex)
        assertEquals(emptyList<Page>(), held.record.state.value.pages)
    }
}
