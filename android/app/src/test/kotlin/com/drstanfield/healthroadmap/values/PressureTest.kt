package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.values.ValueEvent.DayPicked
import com.drstanfield.healthroadmap.values.ValueEvent.Focused
import com.drstanfield.healthroadmap.values.ValueEvent.TextChanged
import java.time.LocalDate
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** US-83 AC5. A blood pressure is one more typed answer, with two boxes. */
class PressureTest {
    private val row = Json.decodeFromString<MyDataRow>("""{"metric":"blood_pressure","label":"Blood pressure","unit":"mmHg"}""")
    private val shown = Shown(row, null, Seen("", 0, "si", "nmol/L", emptyMap()))
    private val today = LocalDate.of(2026, 10, 20)

    private fun sheet(at: Place, entry: Entry = Entry.Waiting(), revision: Int = 5, top: String = "128", bottom: String = "82", day: LocalDate = today) =
        ValueSheet(shown, day, top, bottom, at, Turn(revision, entry))

    @Test
    fun everyPlaceAnswersEveryEvent() {
        val events = listOf(TextChanged("124"), TextChanged("128"), TextChanged("79", true), TextChanged("82", true), Focused(false), Focused(true), DayPicked(today.minusDays(1)))
        for (from in Place.entries) {
            val stays = sheet(from) to null
            val expected = listOf(
                sheet(Place.TOP_TYPED, revision = 6, top = "124") to EntryEffect.Judge,
                stays,
                sheet(Place.BOTTOM, revision = 6, bottom = "79") to EntryEffect.Judge,
                stays,
                if (from == Place.BOTTOM) sheet(Place.TOP, revision = 6) to EntryEffect.Judge else stays,
                if (from == Place.BOTTOM) stays else sheet(Place.BOTTOM, revision = 6) to EntryEffect.Judge,
                sheet(if (from == Place.BOTTOM) from else Place.TOP, revision = 6, day = today.minusDays(1)) to EntryEffect.Judge,
            )
            events.zip(expected).forEach { (event, next) -> assertEquals("$from on ${event::class.simpleName}", next, sheet(from).on(event)) }
            for (event in events) assertEquals("$from while saving", sheet(from, Entry.Saving) to null, sheet(from, Entry.Saving).on(event))
        }
    }

    @Test
    fun movingToTheOtherBoxKeepsWhyTheSaveFailed() {
        val failed = sheet(Place.TOP, Entry.Judged(null, "No."))
        assertEquals("No.", failed.on(Focused(true)).first.turn.words)
        assertEquals(null, failed.on(TextChanged("83", true)).first.turn.words)
    }

    @Test
    fun aReadingToCorrectOpensOnItsSavedPairAndANewOneEmpty() {
        fun opened(correcting: MetricHistoryRow?) = (transition(Values.Idle(), ValuesEvent.Opened(Shown(row, correcting, shown.seen), today)).first as Values.Open).sheet.run { text to bottom }
        val saved = MetricHistoryRow(id = "s", value = "128/82", day = "2026-10-20", status = "active", current = true, correction = false, systolic = "128", diastolic = "82")
        assertEquals("128" to "82", opened(saved))
        assertEquals("a day with one number", "128" to "", opened(saved.copy(diastolic = null)))
        assertEquals("" to "", opened(null))
    }

    @Test
    fun neitherNumberPrints() {
        for (thing in listOf(sheet(Place.BOTTOM), Values.Open(sheet(Place.BOTTOM)), TextChanged("82", true), ValuesEvent.Asked(TextChanged("128")))) {
            for (number in listOf("128", "82")) assertFalse("$thing", number in "$thing")
        }
    }
}
