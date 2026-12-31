package com.drstanfield.healthroadmap.health

import android.content.Intent
import com.drstanfield.healthroadmap.bridge.PhonePlanRows
import com.drstanfield.healthroadmap.calendarChanges
import com.drstanfield.healthroadmap.record.OpenRecord
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC13 to AC15 */
class RecordPagesTest {
    @Test
    fun calendarSignalsIncludeMidnightAndClockChanges() {
        assertEquals(setOf(Intent.ACTION_DATE_CHANGED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED), calendarChanges)
    }

    @Test
    fun onlyAnOutstandingReadTakesAnAnswer() {
        val seen = OpenRecord("{}", emptyHealth(), emptyMap()).seen
        val details = MeasureDetails(seen, null, emptyList(), emptyList())
        val ask = ReadEvent.Ask(details)
        val reading = Load.Reading("old", details)
        val failed = Load.Unread("old", details)
        val next = Load.Shown("next")
        listOf(
            Triple(Load.Loading, ask, Load.Reading(null, details)),
            Triple(Load.Reading(null, details), ReadEvent.Answer(null), Load.Unread(null, details)),
            Triple(Load.Loading, ReadEvent.Answer("next"), Load.Loading),
            Triple(Load.Shown("old"), ask, reading),
            Triple(reading, ReadEvent.Answer(null), failed),
            Triple(reading, ReadEvent.Answer("next"), next),
            Triple(failed, ask, reading),
            Triple(failed, ReadEvent.Answer("next"), failed),
            Triple(next, ReadEvent.Answer(null), next),
        ).forEach { (before, event, after) -> assertEquals(after, before.transition(event)) }
    }

    @Test
    fun onlyTheNamedPageShowsTheDerivedLine() {
        val screen = emptyHealth("creatinine").screen
        val row = screen.myData.vitals.single()
        val plan = PhonePlanRows(cholesterol = emptyList(), tilePages = emptyMap(), egfrOnPage = row.id)
        val data = screen.myData.copy(planRows = plan)
        val reading = Reading.of(row)
        val line = Line(Content.Value("egfr", reading, row), null, Part.WHOLE)
        val health = Health(screen.copy(myData = data), listOf(line))
        assertEquals(reading, health.egfrReading(row.id, "egfr"))
        assertEquals(null, health.egfrReading("lab:egfr", "egfr"))
        assertEquals(null, Health(screen, listOf(line)).egfrReading(row.id, "egfr"))
    }

    @Test
    fun bodySizeSetsTheGuideWidth() {
        assertEquals(620f, readingWidth(1f), 0f)
        assertEquals(1240f, readingWidth(2f), 0f)
    }
}
