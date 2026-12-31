package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.BIRTH
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.HEIGHT
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.SEX
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage.WEIGHT
import com.drstanfield.healthroadmap.engine.Place
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.units
import com.drstanfield.healthroadmap.record.valueOn
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. Each country's units, and an answer typed in the other ones. */
class FirstRunUnitsTest {
    private val run = FirstRunStage("first-run-units")
    private val today get() = LocalDate.now().toString()
    private val text get() = run.stage.record.readText()

    @After
    fun leave() {
        Place.HOME.moveIn()
        run.stage.clear()
    }

    private fun begin() = run.open().also { run.start() }

    @Test
    fun eachCountryIsAskedInItsOwnUnits() {
        val phones = listOf(Triple("en-US", "America/New_York", true), Triple("en-GB", "Europe/London", false), Triple("en-NZ", "Pacific/Auckland", false), Triple("de-DE", "Europe/Berlin", false))
        for ((locale, zone, us) in phones) {
            Place(locale, zone, locale).moveIn()
            run.stage.clear()
            run.stage.folder.mkdirs()
            begin()
            assertEquals(locale, if (us) "conventional" else "si", units(text))
            run.model.answer(SEX)
            run.model.answer(BIRTH)
            assertEquals(locale, listOf(us, us), run.model.question.draft.run { listOf(height.box.us, weight.box.us) })
            run.model.ask(QuestionEvent.BoxChanged(HEIGHT, if (us) Box(true, "", "5", "10") else Box(false, if (locale == "de-DE") "177,8" else "177.8", "", "")))
            run.model.goOn()
            run.model.type(if (us) "180" else if (locale == "de-DE") "81,6" else "81.6")
            run.model.goOn()
            assertEquals(locale, FirstRun.Done, run.model.state)
            val health = runBlocking { run.store.opened().health.screen.myData }
            assertEquals(locale, if (us) "5'10\"" else "178 cm", health.profile.heightText)
            assertEquals(locale, if (us) "180 lbs" else "81.6 kg", health.vitals.first { it.metric == "weight" }.run { "${latest?.value} $unit" })
            assertEquals(locale, 81.6, checkNotNull(valueOn(text, "weight", today)), 0.1)
        }
    }

    @Test
    fun aUnitSwitchShowsTheSameAnswerAndSavesWhatWasTyped() {
        begin()
        run.answerThrough(BIRTH)
        run.model.ask(QuestionEvent.UnitsTapped(HEIGHT, false))
        run.model.type("179.3")
        run.model.ask(QuestionEvent.UnitsTapped(HEIGHT, true))
        assertEquals(Box(true, "", "5", "11"), run.model.question.typed.box)
        run.model.ask(QuestionEvent.UnitsTapped(HEIGHT, false))
        assertEquals("179.3", run.model.question.typed.box.text)
        run.model.ask(QuestionEvent.UnitsTapped(HEIGHT, true))
        run.model.goOn()
        assertEquals(179.3, checkNotNull(run.saved("height") ?: run.saved("heightCm")).toDouble(), 0.01)
    }

    /** The engine turns kilograms into pounds and back, and the two are not the same to the last digit. */
    @Test
    fun aRetryInTheOtherUnitsAsksBeforeItReplacesTheWeightJustSaved() {
        begin()
        run.answerThrough(HEIGHT)
        run.stage.disk.folderSyncFails = true
        run.model.answer(WEIGHT)
        run.stage.disk.folderSyncFails = false
        run.model.goOn()
        assertTrue(run.model.question.entry is Entry.Occupied)
        run.model.ask(EntryEvent.Replaced)
        assertEquals(FirstRun.Done, run.model.state)
        assertEquals(81.5, checkNotNull(valueOn(text, "weight", today)), 0.001)
    }
}
