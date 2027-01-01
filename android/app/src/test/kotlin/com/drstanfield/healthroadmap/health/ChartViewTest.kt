package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.HistoryMarker
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.ui.around
import com.drstanfield.healthroadmap.ui.marks
import com.drstanfield.healthroadmap.ui.stepped
import com.drstanfield.healthroadmap.ui.ticks
import com.drstanfield.healthroadmap.engine.ResolvedWords
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC4: which days a chart shows, and how a finger or TalkBack moves it. */
class ChartViewTest {
    private val json = Json { ignoreUnknownKeys = true }
    private fun fixture(name: String) = checkNotNull(javaClass.getResource("/$name")).readText()
    private val labels = ResolvedWords(fixture("phone-words.json"))
    private val words = QuestionWords.read(fixture("shared-constants.json")).chartWords

    @Serializable
    private class Days(val ranges: List<Range>, val starts: List<Start>, val openings: List<Opening>, val whens: List<When>)

    @Serializable
    private class Range(val range: String, val spoken: String)

    @Serializable
    private class Start(val range: String, val last: String, val start: String)

    @Serializable
    private class Opening(val days: List<String>, val opening: String)

    @Serializable
    private class When(val day: String, val now: String, val timeZone: String, val `when`: String?)

    @Test
    fun theRangesAndDaysAreHealthCores() {
        val table = json.decodeFromString<Days>(fixture("chart-days-cases.json"))
        assertEquals(table.ranges.map { it.range to it.spoken }, ChartRange.entries.map { it.letters to words.ranges[it.letters] })
        fun range(letters: String) = ChartRange.entries.single { it.letters == letters }
        for (case in table.starts) assertEquals("${case.range} ${case.last}", epochDay(case.start), range(case.range).start(day(case.last)))
        for (case in table.openings) assertEquals("${case.days}", range(case.opening), ChartRange.opening(case.days.map(::day)))
        for (case in table.whens) {
            val now = Instant.parse(case.now).atZone(ZoneId.of(case.timeZone)).toLocalDate()
            assertEquals("${case.day} at ${case.now} in ${case.timeZone}", case.`when`, labels.whenOf(case.day, now))
        }
        assertTrue(table.starts.isNotEmpty() && table.openings.isNotEmpty() && table.whens.isNotEmpty())
    }

    @Serializable
    private class Views(val days: List<Long>, val lengths: List<Length>, val held: List<Held>, val labels: List<Label>, val room: List<Room>)

    @Serializable
    private class Length(val window: Long, val length: Double)

    @Serializable
    private class Held(val at: Double, val start: Double, val window: Long, val day: Long?)

    @Serializable
    private class Label(val day: Double, val start: Double, val length: Double, val shown: Boolean)

    @Serializable
    private class Room(val values: List<Double>, val room: List<Double>?)

    @Test
    fun whatIsInViewIsHealthCores() {
        val table = json.decodeFromString<Views>(fixture("chart-view-cases.json"))
        for (case in table.lengths) assertEquals("${case.window}", case.length, chartLength(case.window), 1e-9)
        for (case in table.held) assertEquals("${case.at} from ${case.start}", case.day, chartDayAt(case.at, table.days, case.start, chartLength(case.window)))
        for (case in table.labels) assertEquals("${case.day}", case.shown, chartLabels(case.day, case.start, case.length))
        for (case in table.room) {
            val room = chartRoom(case.values)
            assertEquals("${case.values}", case.room == null, room == null)
            if (room != null) case.room!!.zip(listOf(room.low, room.high)).forEach { (given, drawn) -> assertEquals("${case.values}", given, drawn, 1e-9) }
        }
        assertTrue(table.lengths.isNotEmpty() && table.held.isNotEmpty() && table.labels.isNotEmpty() && table.room.isNotEmpty())
    }

    private fun day(iso: String) = LocalDate.parse(iso).toEpochDay()

    private fun row(iso: String, number: Double?, status: String = "active", current: Boolean = false, bound: Double? = null) =
        MetricHistoryRow(id = "$iso.$number", value = "$number", day = iso, status = status, current = current, correction = false, number = number, bound = bound)

    private fun history(vararg rows: MetricHistoryRow, excluded: Boolean = false, note: String? = null, markers: List<HistoryMarker>? = null) =
        MetricHistory("weight", "Weight", "kg", rows.toList(), note, null, excluded, markers)

    private fun chart(vararg days: String) = checkNotNull(ChartData.of(history(*days.map { row(it, 80.0) }.toTypedArray())))

    @Test
    fun aValueThePlanDoesNotUseIsDrawnAndAMistakeIsNot() {
        val data = checkNotNull(ChartData.of(history(row("2026-12-01", 900.0, current = true), row("2026-11-20", 814.0, status = "entered-in-error"), row("2026-11-20", 92.0), row("2026-11-01", null, bound = 5.0), excluded = true)))
        assertEquals(listOf(5.0 to true, 92.0 to false, 900.0 to false), data.lines.single().map { it.value to it.limit })
        assertEquals("a limit is off the line", listOf(92.0, 900.0), data.joined.single().map { it.value })
        assertEquals(listOf("2026-12-01", "2026-11-20", "2026-11-01"), data.rows.map { it.second.day })
    }

    @Test
    fun halfAPressureIsOnItsOwnLine() {
        val rows = listOf(row("2026-12-01", null).copy(systolicValue = 126.0), row("2026-11-20", null).copy(systolicValue = 124.0, diastolicValue = 79.0, systolicLimit = "<"))
        val data = checkNotNull(ChartData.of(history(*rows.toTypedArray()).copy(metric = "blood_pressure")))
        assertEquals(listOf(listOf(124.0, 126.0), listOf(79.0)), data.lines.map { line -> line.map { it.value } })
        assertEquals(listOf(listOf(126.0), listOf(79.0)), data.joined.map { line -> line.map { it.value } })
    }

    @Test
    fun nothingIsDrawnWithNoNumberOrUnlikeUnits() {
        assertNull(ChartData.of(history()))
        assertNull(ChartData.of(history(row("2026-12-01", null))))
        assertNull(ChartData.of(history(row("2026-12-01", 814.0, status = "entered-in-error"))))
        assertNull(ChartData.of(history(row("2026-12-01", 5.0), row("2026-11-01", 6.0), note = "Example")))
    }

    @Test
    fun aMedicineChangeWidensTheChartAndTwoOnOneDayKeepTheFirst() {
        val data = checkNotNull(ChartData.of(history(row("2026-10-20", 81.0), row("2026-10-20", 80.0), row("2026-10-15", 82.0), markers = listOf(HistoryMarker("a", "2026-12-01", "Example"), HistoryMarker("b", "unknown", "Example")))))
        assertEquals(listOf("2026-10-15", "2026-12-01").map(::day), listOf(data.first, data.newest))
        assertEquals(ChartRange.HALF_YEAR, data.opening)
        assertEquals(81.0, data.row(day("2026-10-20"))?.number)
        assertEquals(3, data.lines.single().size)
        assertEquals("a change with no day is left out", 1, data.markers.size)
    }

    private fun ChartWindow.then(vararg events: ChartEvent) = events.fold(this) { shown, event -> ChartWindow(shown.chart, shown.on(event)) }

    @Test
    fun aChartOpensOnTheNewestDaysAndMovesOnlyOverItsOwn() {
        val shown = ChartWindow(chart("2026-10-20", "2026-01-05", "2024-02-29"), ChartView())
        assertEquals(ChartRange.YEAR, shown.range)
        assertEquals(day("2025-10-20").toDouble(), shown.start, 0.0)
        assertEquals("forward past the newest", shown.start, shown.then(ChartEvent.Moved(-30.0)).start, 0.0)
        assertEquals(shown.start - 12.5, shown.then(ChartEvent.Moved(12.5)).start, 0.0)
        assertEquals("back past the first", day("2024-02-29").toDouble(), shown.then(ChartEvent.Moved(9_999.0)).start, 0.0)
        assertEquals("every day fits", 0.0, ChartWindow(chart("2026-10-20", "2026-10-16"), ChartView()).furthest, 0.0)
    }

    @Test
    fun anotherRangeStartsAtTheNewestAndTheSameOneStaysPut() {
        val moved = ChartWindow(chart("2026-10-20", "2026-01-05", "2024-02-29"), ChartView()).then(ChartEvent.Moved(40.0), ChartEvent.Held(day("2026-01-05").toDouble()))
        assertEquals(day("2026-01-05"), moved.held)
        assertEquals(moved.start, moved.then(ChartEvent.Picked(ChartRange.YEAR)).start, 0.0)
        val week = moved.then(ChartEvent.Picked(ChartRange.WEEK))
        assertEquals(day("2026-10-14").toDouble(), week.start, 0.0)
        assertNull(week.held)
    }

    @Test
    fun aNewerValueBringsTheChartBackAndKeepsTheRange() {
        val moved = ChartWindow(chart("2026-10-20", "2026-01-05"), ChartView()).then(ChartEvent.Picked(ChartRange.WEEK), ChartEvent.Moved(40.0))
        assertEquals(moved.start, ChartWindow(chart("2026-10-20", "2026-03-01", "2026-01-05"), moved.view).start, 0.0)
        val newer = ChartWindow(chart("2026-10-25", "2026-10-20", "2026-01-05"), moved.view)
        assertEquals(ChartRange.WEEK to day("2026-10-19").toDouble(), newer.range to newer.start)
    }

    @Test
    fun aRemovedOldValueLeavesNoEmptyChart() {
        val moved = ChartWindow(chart("2026-10-20", "2026-01-05", "2024-02-29"), ChartView()).then(ChartEvent.Moved(9_999.0))
        assertEquals(day("2026-01-05").toDouble(), ChartWindow(chart("2026-10-20", "2026-01-05"), moved.view.copy(picked = ChartRange.WEEK)).start, 0.0)
        val short = ChartWindow(chart("2026-10-20", "2026-10-14"), moved.view)
        assertEquals(ChartRange.WEEK to day("2026-10-14").toDouble(), short.range to short.start)
    }

    @Test
    fun aFingerHoldsOnlyWhatIsInViewAndLetsGo() {
        val shown = ChartWindow(chart("2026-10-20", "2026-10-14", "2026-10-13"), ChartView()).then(ChartEvent.Picked(ChartRange.WEEK))
        assertEquals("on the edge", day("2026-10-14"), shown.then(ChartEvent.Held(shown.start)).held)
        assertNull(shown.then(ChartEvent.Held(shown.start), ChartEvent.Released).held)
        val none = ChartWindow(chart("2026-10-20", "2026-01-05"), ChartView()).then(ChartEvent.Picked(ChartRange.WEEK), ChartEvent.Moved(60.0))
        assertNull("a week with none", none.then(ChartEvent.Held(none.start + 3)).held)
    }

    @Test
    fun talkBackReadsEachRowInTurnAndBringsItIntoView() {
        val shown = ChartWindow(chart("2026-10-20", "2026-06-01", "2026-01-05"), ChartView()).then(ChartEvent.Picked(ChartRange.WEEK))
        assertEquals("the newest first", 2, shown.reading)
        val older = shown.then(ChartEvent.Read(1))
        assertEquals("2026-06-01", older.read.second.day)
        assertEquals(day("2026-06-01").toDouble(), older.start, 0.0)
        assertNull("the headline stays", older.held)
        assertEquals("2026-01-05", older.then(ChartEvent.Read(-4)).read.second.day)
        val back = older.then(ChartEvent.Read(9))
        assertEquals("2026-10-20", back.read.second.day)
        assertEquals("its whole day shows", day("2026-10-20") + 1.0, back.start + back.length, 1e-9)
        assertEquals(listOf(3, 1, 2, 1), listOf(stepped(2, 2.05f), stepped(2, 1.9f), stepped(2, 2f), stepped(0, 1.0001f)))
    }

    @Test
    fun aLineRunsOnToTheNextPointOnEitherSide() {
        val points = (0L..9L).map { ChartPoint(it, 1.0, false) }
        assertEquals(listOf(2L, 3L, 4L, 5L, 6L), points.around(3.0, 6.0).map { it.day })
        assertEquals("a gap still has its line", listOf(0L, 9L), listOf(points.first(), points.last()).around(3.0, 6.0).map { it.day })
        assertEquals(emptyList<ChartPoint>(), emptyList<ChartPoint>().around(3.0, 6.0))
    }

    /** The first two as the iPhone draws the sample record. */
    @Test
    fun theAxisHasTheIPhonesNumbers() {
        assertEquals(0 to listOf(75.0, 80.0, 85.0, 90.0), marks(checkNotNull(chartRoom(listOf(81.4, 84.2)))))
        assertEquals(0 to listOf(75.0, 100.0, 125.0, 150.0), marks(TrendRange(79.0, 131.0)))
        assertEquals(1 to listOf(7.5, 10.0, 12.5, 15.0), marks(TrendRange(7.9, 13.1)))
        assertEquals(2, marks(TrendRange(0.79, 0.86)).first)
        assertEquals("a very large value", 0, marks(TrendRange(250e9, 262e9)).first)
        assertEquals("on its own marks", listOf(0.0, 1.0, 2.0, 3.0), marks(TrendRange(0.0, 3.0)).second)
    }

    @Test
    fun theAxisHasTheIPhonesDays() {
        fun marked(range: ChartRange, last: String, sparse: Boolean = false) = range.start(day(last)).let { start ->
            range.ticks(start.toDouble(), start + chartLength(day(last) - start), sparse).map { "${LocalDate.ofEpochDay(it)}" }
        }
        assertEquals(listOf("2026-11-15", "2026-11-17", "2026-11-19", "2026-11-21"), marked(ChartRange.WEEK, "2026-11-20"))
        assertEquals(listOf("2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15"), marked(ChartRange.MONTH, "2026-11-20"))
        assertEquals(listOf("2026-07-01", "2026-09-01", "2026-11-01"), marked(ChartRange.HALF_YEAR, "2026-11-20"))
        assertEquals(listOf("2026-02-01", "2026-05-01", "2026-08-01", "2026-11-01"), marked(ChartRange.YEAR, "2026-11-20"))
        assertEquals("over the turn of the year", listOf("2026-09-01", "2026-11-01", "2027-01-01"), marked(ChartRange.HALF_YEAR, "2027-02-20"))
        assertEquals(2, marked(ChartRange.YEAR, "2026-11-20", sparse = true).size)
    }
}
