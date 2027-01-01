package com.drstanfield.healthroadmap.supplements

import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import com.drstanfield.healthroadmap.bridge.SupplementSearchOption
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.healthOf
import com.drstanfield.healthroadmap.health.tints
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.Figures
import com.drstanfield.healthroadmap.ui.HealthList
import com.drstanfield.healthroadmap.ui.LocalFigures
import com.drstanfield.healthroadmap.ui.MAYBE_SAVED
import com.drstanfield.healthroadmap.ui.MedicineControls
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import com.drstanfield.healthroadmap.ui.SupplementControls
import com.drstanfield.healthroadmap.ui.ValueControls
import com.drstanfield.healthroadmap.values.Values
import java.time.Instant
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Supplements on My health and in the search: ticked, unticked, added, and taken again. */
class SupplementListTest : SupplementPages() {
    @Test
    fun aTickSavesTheUsualDoseAndAnUntickKeepsTheHistory() {
        show(taking())
        // US-83 AC64
        toList(tick("Creatine"))
        fun hint() = stage.onNode(tick("Creatine")).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsActions.OnClick].label
        assertEquals("Adds it to your supplements", hint())
        tapTick("Creatine")
        assertEquals(listOf(Taken("creatine", "Creatine", 5.0, "g")), stored)
        stage.onNode(tick("Creatine")).assertIsOn()
        assertEquals("Stops it in your supplements", hint())
        waitFor("5 g")
        tapTick("Creatine")
        assertEquals(listOf(Taken("creatine", "Creatine", 5.0, "g", "stopped")), stored)
        stage.onNode(tick("Creatine")).assertIsOff()
        assertEquals(listOf("started", "stopped"), history("creatine"))
        assertEquals(2, files.disk.recordsWritten)
        // US-83 AC29
        draw()
        assertEquals(List(2) { HapticFeedbackType.SegmentTick }, touches)
    }

    @Test
    fun aStoppedOneComesBackAsItWasByItsTickAndByTakingAgain() {
        val brand = Taken("creatine", "Brand X", 3.125, "scoops", "stopped")
        val zinc = Taken("zinc", "Zinc", 15.0, "mg", "stopped")
        show(taking(brand, zinc))
        tapTick("Creatine")
        assertEquals(listOf(brand.copy(status = "active"), zinc), stored)
        toList(hasText("Taking again"))
        waitFor("Zinc")
        stage.onNode(hasText("Taking again")).performClick()
        rests()
        assertEquals(listOf("active", "active"), stored.map { it.status })
        assertEquals(zinc.copy(status = "active"), stored.last())
        assertEquals(0, count(hasText("Taking again")))
    }

    /** An older entry typed by name is the suggested row's own, not a second one. */
    @Test
    fun anOlderTypedEntryTicksItsRowAndIsNotDoubled() {
        show(taking(Taken("custom_creatine", "creatine", 3.0, "g")))
        toList(tick("Creatine"))
        stage.onNode(tick("Creatine")).assertIsOn()
        openEntry("3 g")
        typeDose("4")
        tapBar("Save")
        assertEquals(listOf(Taken("custom_creatine", "creatine", 4.0, "g")), stored)
        tapTick("Creatine")
        assertEquals(listOf(Taken("custom_creatine", "creatine", 4.0, "g", "stopped")), stored)
    }

    @Test
    fun aListedNameIsFoundAndAdded() {
        show(taking())
        openSearch()
        typeWords("vitamin d")
        tap("Vitamin D")
        rests()
        assertEquals(listOf(Taken("vitamin_d", "Vitamin D", null, "IU")), stored)
        assertEquals(Supplements.Idle(), held.supplements.state)
    }

    @Test
    fun aNewNameIsAddedOnce() {
        show(taking())
        openSearch()
        typeWords("  Invented Root ")
        tap("Add “Invented Root”")
        rests()
        assertEquals(listOf("Invented Root" to "active"), stored.map { it.name to it.status })
        openSearch()
        typeWords(" invented ROOT ")
        assertEquals("a name taken now is not offered", 0, count(hasText("Add “", substring = true)))
        tapBar("Cancel")
        assertEquals("nor added behind the page's back", SaveResult.Saved, change(SupplementChange.Add(SupplementSearchOption("custom", null, "INVENTED root"))))
        assertEquals(1 to 1, stored.size to files.disk.recordsWritten)
    }

    @Test
    fun aDoubleTapSavesOnceAndEveryOtherTickWaits() {
        show(taking())
        toList(tick("Creatine"))
        val go = CountDownLatch(1)
        files.disk.otherWriter = { go.await() }
        try {
            onMain { repeat(2) { held.supplements.tap(SupplementChange.Tick("creatine")) } }
            stage.waitForIdle()
            stage.onNode(tick("Creatine")).assertIsNotEnabled()
        } finally {
            go.countDown()
        }
        rests()
        assertEquals(1 to 1, files.disk.recordsWritten to stored.size)
    }

    @Test
    fun aFullPhoneSaysSoAndNothingIsTicked() {
        show(taking())
        val before = files.record.readText()
        files.disk.isFull = true
        tapTick("Creatine")
        waitFor("That could not be saved.")
        tapInDialog("OK")
        stage.waitForIdle()
        stage.onNode(tick("Creatine")).assertIsOff()
        assertEquals(before, files.record.readText())
        openSearch()
        typeWords("Invented Root")
        tap("Add “Invented Root”")
        rests()
        waitFor("That could not be saved.")
        waitFor("Invented Root")
        assertEquals(before, files.record.readText())
        files.disk.isFull = false
        tap("Add “Invented Root”")
        rests()
        assertEquals(listOf("Invented Root"), stored.map { it.name })
    }

    @Test
    fun aTickThatIsNotConfirmedSaysSo() {
        show(taking())
        files.disk.folderSyncFails = true
        tapTick("Creatine")
        waitFor(MAYBE_SAVED)
        assertEquals("it may be saved, so nothing says it is not", 0, count(hasText("Not saved")))
        tapInDialog("OK")
        stage.waitForIdle()
        stage.onNode(tick("Creatine")).assertIsOn()
        files.disk.folderSyncFails = false
        assertEquals(SaveResult.Saved, change(SupplementChange.Tick("creatine")))
        assertEquals(1, stored.size)
    }

    /** This app never knows the shop's country, so it asks for the list with none: no product, link, price or ownership line can come. */
    @Test
    fun noProductShows() {
        show()
        val supplements = checkNotNull(runBlocking { store.opened() }.health.screen.myData.supplements.list)
        val rows = supplements.rows + supplements.group?.rows.orEmpty()
        assertTrue(rows.size > 8)
        assertEquals(emptyList<Any>(), rows.filter { it.product != null || it.confirmInCard == true } + supplements.lines + listOfNotNull(supplements.fdaLine))
        val said = "${supplements.rows.map { listOf(it.title, it.line, it.card) }}"
        for (words in listOf("MicroVitamin", "Amazon", "$")) assertTrue(words, words !in said)
    }

    /** Only a list with a country asks this now. The answer is drawn as the engine gives it. */
    @Test
    fun aRowThatAsksOpensItsWarningBeforeItSaves() {
        show(taking())
        val listed = runBlocking { checkNotNull(EngineClient(StoreStage.engine, "test").screen(files.record.readText(), Instant.now(), market = "US").valueOrNull()?.let(::healthOf)) }
        val asks = listed.lines.firstNotNullOf { line -> (line.content as? Content.Supplement)?.takeIf { it.confirm != null } }
        stage.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                RoadmapTheme(false) {
                    CompositionLocalProvider(LocalSaveableStateRegistry provides null, LocalFigures provides Figures(held.record.words.figureWords, held.record::figure)) {
                        HealthList(listed, tints, ValueControls(Values.Idle(), held.record.words) {}, SupplementControls(held.supplements.state, held.record.words, held.supplements), MedicineControls(Medicines.Idle, held.record.words, null), {}, null)
                    }
                }
            }
        }
        toList(tick(asks.row.title))
        stage.onNode(tick(asks.row.title)).performClick()
        stage.waitForIdle()
        val confirm = hasText(checkNotNull(asks.confirm)) and hasClickAction()
        toList(confirm)
        val warnings = checkNotNull(asks.row.product?.safety).also { assertTrue(it.isNotEmpty()) }
        val button = stage.onNode(confirm).fetchSemanticsNode().positionInRoot.y
        for (words in warnings) assertTrue(words, stage.onNode(hasText(words)).fetchSemanticsNode().positionInRoot.y < button)
        assertEquals("nothing is asked of the record yet", Supplements.Idle(), held.supplements.state)
        stage.onNode(confirm).performClick()
        // This store's own list has no such row, so the save it was asked for fails.
        waitUntil("the tick is asked for") { held.supplements.state == Supplements.Idle("That could not be saved.") }
        assertEquals(emptyList<Taken>(), stored)
    }
}
