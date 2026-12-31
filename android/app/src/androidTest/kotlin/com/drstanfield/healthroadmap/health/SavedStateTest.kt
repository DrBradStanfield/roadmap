package com.drstanfield.healthroadmap.health

import android.os.Bundle
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.medicines.Dose
import com.drstanfield.healthroadmap.medicines.MedicineDraft
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.medicines.MedicinesEvent
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent
import com.drstanfield.healthroadmap.supplements.SupplementPage
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.supplements.SupplementsEvent
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC5. What Android keeps of a screen names no test, question or guide. */
class SavedStateTest {
    @get:Rule
    val stage = AndroidComposeTestRule(ActivityScenarioRule<MainActivity>(sampleIntent), ::activityOf)

    private fun saved(more: Bundle.() -> Unit = {}): String {
        val bundle = Bundle().apply(more)
        stage.waitForIdle()
        stage.activityRule.scenario.onActivity { instrumentation.callActivityOnSaveInstanceState(it, bundle) }
        // Saving by hand leaves the activity stopped, and Compose draws nothing until it resumes.
        stage.activityRule.scenario.moveToState(Lifecycle.State.CREATED).moveToState(Lifecycle.State.RESUMED)
        // A dialog's window keeps a random id of its own.
        assertEquals("what Compose hands Android", emptyList<String>(), composeKeeps(bundle).filterNot { Regex("\\[[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}]$") in it })
        return bytesOf(bundle)
    }

    /** Through the app itself. Android recreates the activity in the same way for a new theme, text size or density. */
    @Test
    fun aRecreatedActivityKeepsItsPlaceAndOpenCardsInMemoryOnly() {
        fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodesWithText(words).fetchSemanticsNodes().isNotEmpty() }
        waitFor("My health")
        val health = (stage.activity.model.state.value as HealthState.Shown).health
        val card = health.lines.mapNotNull { it.content as? Content.Card }.last().suggestion
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.title))
        stage.onNodeWithText(card.title).performClick()
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.title))
        waitFor(card.description)
        val names = health.lines.map { it.key } + card.id
        assertEquals(emptyList<String>(), saved().let { text -> names.filter { it in text } })

        val before = stage.activity
        stage.activityRule.scenario.recreate()
        waitFor(card.title)
        assertNotSame(before, stage.activity)
        stage.onNodeWithText(card.title).assertIsDisplayed()
        waitFor(card.description)
    }

    /** A stopped drawing stays stopped. What is kept of it names nothing. */
    @Test
    fun aStoppedDrawingIsKeptInMemoryOnly() {
        fun waitFor(what: SemanticsMatcher) = stage.waitUntil(20_000) { stage.onAllNodes(what).fetchSemanticsNodes().isNotEmpty() }
        waitFor(hasText("My health"))
        val card = (stage.activity.model.state.value as HealthState.Shown).health.lines.mapNotNull { it.content as? Content.Card }.first { it.suggestion.figure != null }.suggestion
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.title))
        stage.onNodeWithText(card.title).performClick()
        val drawing = hasContentDescription("Illustration")
        waitFor(drawing)
        stage.onNode(drawing).performScrollTo()
        waitFor(drawing and hasClickAction())
        stage.onNode(drawing).performClick()
        waitFor(hasStateDescription("Paused"))
        val key = checkNotNull(card.figure).figure.value
        assertEquals(emptyList<String>(), saved().let { text -> listOf(key, "Paused", "FigurePlayback").filter { it in text } })
        stage.activityRule.scenario.recreate()
        waitFor(hasStateDescription("Paused"))
    }

    @Test
    fun theAlcoholQuestionIsKeptInMemoryOnly() {
        fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodesWithText(words).fetchSemanticsNodes().isNotEmpty() }
        waitFor("My health")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Reduce alcohol intake"))
        stage.onNodeWithText("Reduce alcohol intake").performClick()
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Dismiss"))
        stage.onNodeWithText("Dismiss").performClick()
        waitFor("I drink")
        val words = listOf("lcohol", "drink", "Dismiss")
        assertEquals(emptyList<String>(), saved().let { text -> words.filter { it in text } })
        stage.activityRule.scenario.recreate()
        waitFor("I drink")
        stage.onNodeWithText("Cancel").performClick()

        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("My health"))
        stage.onNodeWithContentDescription("About you").performClick()
        waitFor("Alcohol")
        stage.onNodeWithText("Alcohol").performClick()
        waitFor("I drink")
        assertEquals(emptyList<String>(), saved().let { text -> words.filter { it in text } })
    }

    /** Android turns the phone the same way. */
    @Test
    fun aScreeningsPageQuestionAndDraftAreKeptInMemoryOnly() {
        fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodesWithText(words).fetchSemanticsNodes().isNotEmpty() }
        val names = listOf("olorectal", "creening", "FIT", "fit_annual", "olonoscopy", "2025-09", "Sep 2025", "Aug 2023", "Abnormal", "abnormal", "PSA", "psa", "ung cancer")
        fun assertNamesNothing() = assertEquals(emptyList<String>(), saved().let { text -> names.filter { it in text } })
        fun openRow(screening: String) {
            stage.waitUntil(20_000) { stage.onAllNodesWithTag(HEALTH_LIST).fetchSemanticsNodes().isNotEmpty() }
            val content = (stage.activity.model.state.value as HealthState.Shown).health.lines.firstNotNullOf { line -> (line.content as? Content.Screening)?.takeIf { it.line.id == screening } }
            stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(content.line.title) and hasClickAction())
            stage.onNode(hasText(content.line.title) and hasClickAction()).performClick()
        }
        openRow("colorectal")
        waitFor("Past tests")
        assertNamesNothing()
        stage.onNodeWithText("Edit").performScrollTo().performClick()
        waitFor("Edit test")
        stage.onNodeWithText("Abnormal").performScrollTo().performClick()
        assertNamesNothing()
        stage.activityRule.scenario.recreate()
        waitFor("Edit test")
        val entry = (stage.activity.screenings.state as Screenings.Testing).entry
        assertEquals(listOf("2025-09", "abnormal"), listOf(entry.draft.month, entry.draft.result))
        stage.onNodeWithText("Remove this test").performScrollTo().performClick()
        waitFor("Remove this test?")
        assertNamesNothing()
        stage.activityRule.scenario.recreate()
        waitFor("Remove this test?")
        stage.activityRule.scenario.onActivity { it.screenings.send(ScreeningsEvent.Closed) }
        stage.activityRule.scenario.onActivity { it.screenings.send(ScreeningsEvent.Closed) }
        stage.waitForIdle()

        stage.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        openRow("prostate")
        waitFor("PSA")
        assertNamesNothing()
    }

    /** The page, what is typed, the question over it and the search. */
    @Test
    fun aSupplementsPageAndDraftAreKeptInMemoryOnly() {
        fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodesWithText(words).fetchSemanticsNodes().isNotEmpty() }
        val names = listOf("itamin", "upplement", "Zorblium", "Stop taking", "Which one", "4321")
        fun assertNamesNothing() = assertEquals(emptyList<String>(), saved().let { text -> names.filter { it in text } })
        fun state() = stage.activity.supplements.state
        waitFor("My health")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Vitamin D3") and hasClickAction())
        assertNamesNothing()
        stage.onNode(hasText("Vitamin D3") and hasClickAction()).performClick()
        waitFor("Dose")
        stage.onNode(hasSetTextAction()).performTextReplacement("4321")
        assertNamesNothing()
        stage.activityRule.scenario.recreate()
        waitFor("Dose")
        assertEquals("4321", ((state() as Supplements.Open).page as SupplementPage.Sheet).draft.dose)
        stage.onNodeWithText("Stop taking Vitamin D3").performScrollTo().performClick()
        waitFor("Stop taking Vitamin D3?")
        assertNamesNothing()
        stage.activityRule.scenario.recreate()
        waitFor("Stop taking Vitamin D3?")
        repeat(2) { stage.activityRule.scenario.onActivity { it.supplements.send(SupplementsEvent.Closed) } }
        stage.waitForIdle()

        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Add another supplement"))
        stage.onNodeWithText("Add another supplement").performClick()
        waitFor("Add a supplement")
        stage.onNode(hasSetTextAction()).performTextReplacement("Zorblium")
        waitFor("Add “Zorblium”")
        assertNamesNothing()
        stage.activityRule.scenario.recreate()
        waitFor("Add “Zorblium”")
        stage.activityRule.scenario.onActivity { it.supplements.send(SupplementsEvent.Closed) }
        stage.waitForIdle()
    }

    /** The sheet, what is picked and what is typed. */
    @Test
    fun aMedicinesSheetAndDraftAreKeptInMemoryOnly() {
        fun waitFor(words: String) = stage.waitUntil(20_000) { stage.onAllNodesWithText(words).fetchSemanticsNodes().isNotEmpty() }
        val names = listOf("tatin", "zetimibe", "taking", "Taking", "tolerated", "Medicine", "4321", "Not sure")
        fun assertNamesNothing() = assertEquals(emptyList<String>(), saved().let { text -> names.filter { it in text } })
        fun sheet() = (stage.activity.medicines.state as Medicines.Open).sheet
        waitFor("My health")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Statin") and hasClickAction())
        assertNamesNothing()
        stage.onNode(hasText("Statin") and hasClickAction()).performClick()
        waitFor("Status")
        stage.onNode(hasText("Rosuvastatin") and hasClickAction()).performScrollTo().performClick()
        stage.onNode(hasText("Other") and hasClickAction()).performScrollTo().performClick()
        waitFor("Dose")
        stage.onNode(hasSetTextAction()).performTextReplacement("4321")
        assertNamesNothing()
        val before = stage.activity
        stage.activityRule.scenario.recreate()
        waitFor("Status")
        assertNotSame(before, stage.activity)
        assertEquals(MedicineDraft("taking", "rosuvastatin", Dose.Typed("4321")), sheet().draft)
        assertNamesNothing()
        stage.activityRule.scenario.onActivity { it.medicines.send(MedicinesEvent.Closed) }
        stage.waitForIdle()
    }

    @Test
    fun theSavedBundleNamesNothingThatWasOpened() {
        val invented = mapOf(
            "id" to "zorblium-row", "metricName" to "zorblium", "unit" to "units", "recordedAt" to "2026-09-30",
            "createdAt" to "2026-09-30T08:00:00.000Z", "source" to "manual", "status" to "active",
        )
        val record = changed(appText("sample-record.json"), "labValues") { rows ->
            JsonArray(rows.jsonArray + JsonObject(invented.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(7))))
        }
        val health = runBlocking { openSample(record).use { checkNotNull(it.health()) } }
        val lab = health.screen.myData.rows.first { it.metric == "zorblium" }
        val question = checkNotNull(health.screen.plan.questions).cards.first()
        val card = health.lines.mapNotNull { it.content as? Content.Card }.first()
        val guide = LibraryLink("invented-guide", "Invented guide")
        val pages = listOf(Page.Measure(lab), Page.Question(question), Page.Guide(guide))
        val names = listOf("zorblium", "Zorblium", "invented-guide", "Invented guide", card.suggestion.id) + health.lines.map { it.key } + pages.map { it.key }

        assertTrue("the search finds nothing it should", "zorblium" in saved { putString("planted", "zorblium") })
        for (open in listOf(emptyList<Page>()) + pages.map { listOf(it) }) {
            stage.show(HealthState.Shown(health, open))
            if (open.isEmpty()) {
                stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText(card.suggestion.title))
                stage.onNodeWithText(card.suggestion.title).performClick()
            }
            val text = saved()
            assertEquals(emptyList<String>(), names.filter { it in text })
        }
    }
}
