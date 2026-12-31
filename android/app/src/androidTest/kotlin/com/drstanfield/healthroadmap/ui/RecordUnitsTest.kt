package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.AboutYouEvent
import com.drstanfield.healthroadmap.onboarding.QuestionEvent
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.units
import com.drstanfield.healthroadmap.values.Shown
import com.drstanfield.healthroadmap.values.ValueEvent
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.values.ValuesEvent
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. The record's own units, chosen on About you. */
class RecordUnitsTest : DeletePages() {
    private fun unitsNow() = runBlocking { store.opened() }.health.screen.myData.rows.associate { it.metric to it.unit }

    private fun choose(words: String) {
        tap("Units")
        pick(words)
        waitUntil("the save is over") { held.aboutYou.state !is AboutYou.Saving }
        stage.waitForIdle()
    }

    private fun openAboutYou() {
        waitFor("My health")
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("My health"))
        stage.onNodeWithContentDescription("About you").performClick()
        waitFor("Units")
    }

    @Test
    fun aSwitchRedrawsEveryNumberAndEndsEachTestsOwnUnits() {
        show()
        val metric = unitsNow()
        assertEquals(SaveResult.Saved, runBlocking { store.chooseUnits("ldl", "conventional") })
        assertEquals("mg/dL", unitsNow().getValue("ldl"))
        openAboutYou()
        stage.onNode(hasText("Units") and hasText("Metric")).fetchSemanticsNode()
        stage.onNode(hasText("Height") and hasText("176 cm")).fetchSemanticsNode()

        val before = files.record.readText()
        choose("Metric")
        assertEquals("the units already chosen change nothing", before, files.record.readText())
        assertEquals("mg/dL", unitsNow().getValue("ldl"))

        choose("US")
        assertEquals("conventional", units(files.record.readText()))
        stage.onNode(hasText("Units") and hasText("US")).fetchSemanticsNode()
        assertEquals(0, count(hasText("176 cm")))
        val switched = runBlocking { store.opened() }.health.screen.myData.rows
        for (row in switched.filter { it.switchable == true }) assertTrue("${row.metric} is in ${row.unit}", row.unit != metric.getValue(row.metric))
        goBack()
        val weight = switched.first { it.metric == "weight" }
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasContentDescription("Weight,", substring = true) and hasContentDescription("${weight.latest?.value} lbs", substring = true))

        openAboutYou()
        choose("Metric")
        assertEquals("the unit chosen for one test went with the first switch", metric, unitsNow())
        choose("US")
        store = files.store()
        assertEquals("US after a restart", switched.associate { it.metric to it.unit }, unitsNow())
        assertEquals(emptyMap<String, String>(), runBlocking { store.opened() }.choices)
    }

    @Test
    fun aFullPhoneKeepsTheOldUnitsAndSaysSo() {
        show()
        openAboutYou()
        files.disk.isFull = true
        choose("US")
        waitFor("That could not be saved.")
        stage.onNode(hasText("Units") and hasText("Metric")).fetchSemanticsNode()
        assertEquals("si", units(files.record.readText()))
    }

    @Test
    fun aSwitchThatIsNotConfirmedSaysSoUntilItIs() {
        show()
        openAboutYou()
        files.disk.folderSyncFails = true
        repeat(2) {
            choose("US")
            waitFor(MAYBE_SAVED)
        }
        files.disk.folderSyncFails = false
        choose("US")
        assertEquals(AboutYou.Showing() to "conventional", held.aboutYou.state to units(files.record.readText()))
        val before = files.disk.recordsWritten
        choose("US")
        assertEquals("saved units chosen again write nothing", AboutYou.Showing() to before, held.aboutYou.state to files.disk.recordsWritten)
    }

    /** One activity holds a page, a sheet and the height while another switches the units. */
    @Test
    fun whatIsOpenElsewhereKeepsItsTextAndAPageIsReadAgain() {
        show()
        val row = runBlocking { store.opened() }.run { health.screen.myData.rows.first { it.metric == "weight" } to seen }
        onMain {
            held.record.open(Page.Measure(row.first))
            held.values.send(ValuesEvent.Opened(Shown(row.first, null, row.second), LocalDate.now()))
            held.values.send(ValuesEvent.Asked(ValueEvent.TextChanged("81.5")))
            held.aboutYou.openHeight()
        }
        waitUntil("the height is open") { held.aboutYou.state is AboutYou.Height }
        onMain { height.run { held.aboutYou.send(AboutYouEvent.Asked(QuestionEvent.BoxChanged(step, typed.box.copy(text = "171")))) } }
        waitUntil("both can be saved") { sheet.turn.canSave && height.canContinue }

        val other = onMain { Held() }
        onMain { other.aboutYou.send(AboutYouEvent.Picked(EngineEdit.Units("conventional"))) }
        waitUntil("the units are switched") { other.aboutYou.state == AboutYou.Showing() && units(files.record.readText()) == "conventional" }
        waitUntil("the page is read again") { ((held.record.state.value as HealthState.Shown).pages.single() as Page.Measure).let { (it.read as? Load.Shown)?.value?.history?.unit == "lbs" } }
        assertEquals("81.5" to "171", onMain { sheet.text to height.typed.box.text })

        val switched = files.record.readText()
        onMain {
            held.values.send(ValuesEvent.Asked(EntryEvent.Continued(sheet.turn.revision)))
            held.aboutYou.send(AboutYouEvent.Asked(EntryEvent.Continued(height.revision)))
        }
        waitUntil("both are refused") { (sheet.turn.entry as? Entry.Judged)?.words != null && (height.entry as? Entry.Judged)?.words != null }
        val words = onMain { listOf(sheet.turn, height.turn).map { (it.entry as Entry.Judged).words.orEmpty() } }
        for (said in words) assertTrue(said, said.startsWith("Your units changed while this was open"))
        assertEquals("81.5" to "171", onMain { sheet.text to height.typed.box.text })
        assertEquals(switched, files.record.readText())
    }

    private val sheet get() = (held.values.state as Values.Open).sheet
    private val height get() = (held.aboutYou.state as AboutYou.Height).question
}
