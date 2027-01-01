package com.drstanfield.healthroadmap.healthconnect

import com.drstanfield.healthroadmap.health.ChartData
import com.drstanfield.healthroadmap.health.ChartEvent
import com.drstanfield.healthroadmap.health.ChartPoint
import com.drstanfield.healthroadmap.health.ChartView
import com.drstanfield.healthroadmap.health.ChartWindow
import com.drstanfield.healthroadmap.healthconnect.LiveState.*
import java.io.File
import java.time.Instant
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LiveModelTest {
    @get:Rule val folder = TemporaryFolder()
    private val all = Metric.entries.toSet()
    private val steps = setOf(Metric.steps)
    private val point = LivePoint(Instant.now().minusSeconds(1), 0.0)
    private val rows = Readings(mapOf(Metric.steps to listOf(point)))
    private val reader = FakeLiveReader(rows, all)
    private val erasures = MutableSharedFlow<Unit>()
    private var generation = 0L
    private val access by lazy { LiveAccess(File(folder.root, "mark"), reader) }
    private fun window() = LiveModel(access, erasures, { generation }, { generation == it },
        Dispatchers.Unconfined, Dispatchers.Unconfined)
    private val model by lazy { window() }
    private val state get() = model.state.value

    private fun ask(): Ticket {
        model.resume()
        assertEquals(NotConnected, state)
        model.connect {}
        return (state as Requesting).ticket
    }

    private suspend fun connect(metrics: Grants) {
        model.answer(ask(), reader.request(metrics))
        assertTrue(state is Answered)
        model.resume()
    }

    @Test fun returnChecksStatusMarkAndGrantsInOrderUS83AC22() = runBlocking {
        for (reason in Availability.Missing.entries) {
            reader.status = reason
            model.refresh()
            assertEquals(Unavailable(reason), state)
        }
        reader.status = Availability.Available
        model.refresh()
        assertTrue(reader.calls.all { it == "availability" })
        connect(steps)
        val showing = state as Showing
        assertSame(point, showing.readings[Metric.steps].single())
        assertEquals(steps, showing.grants)
        assertEquals("Showing", showing.toString())
        assertEquals(0L, folder.root.listFiles()!!.single().length())
        model.resume()
        assertTrue(state is Showing)
        model.leave()
        assertEquals(Away, state)
        reader.calls.clear()
        model.resume()
        assertEquals(listOf("availability", "grants", "read", "grants"), reader.calls)
        reader.allowed = emptySet()
        model.resume()
        assertEquals(Denied, state)
    }

    @Test fun chartPositionStaysInThisWindowUntilEraseUS83AC22() = runBlocking {
        connect(steps)
        val key = Metric.steps.name
        val opening = "D"
        val axis = ChartData.LiveAxis(0, 48, 24, true) { "" }
        val points = listOf(ChartPoint(1, point.value, false))
        val data = ChartData(listOf(points), emptyList(), emptyList(), axis)
        val chart = ChartWindow(data, ChartView())
        model.change(key, opening, FitnessEvent.Move(chart, ChartEvent.Moved(Math.PI)))
        model.leave()
        model.resume()
        val view = model.view(key, opening) as FitnessView.Viewing
        assertEquals(Math.PI, view.chart.back, 0.0)
        assertEquals(FitnessView.Opening(opening), window().view(key, opening))
        assertTrue(access.erase())
        assertEquals(FitnessView.Opening(opening), model.view(key, opening))
    }

    @Test fun readingStartsAtALocalMidnightWithinThirtyDaysUS83AC22() = runBlocking {
        connect(steps)
        assertTrue(reader.range <= java.time.Duration.ofDays(30))
        for ((zone, now, start) in listOf(
            Triple("Pacific/Auckland", "2027-01-01T14:37", "2026-12-03T00:00"),
            Triple("Asia/Kolkata", "2027-01-01T00:20", "2026-12-03T00:00"),
            // The clocks went back on 1 November: 29 days and a late evening are over 30 days.
            Triple("America/New_York", "2026-11-10T23:30", "2026-10-13T00:00"),
        )) {
            val place = java.time.ZoneId.of(zone)
            fun at(text: String) = java.time.LocalDateTime.parse(text).atZone(place).toInstant()
            assertEquals(zone, at(start), firstMidnight(at(now), place))
        }
    }

    @Test fun anEraseDoesNotWaitForARevokeThatNeverAnswersUS83AC22() = runBlocking {
        connect(steps)
        reader.beforeRevoke = { kotlinx.coroutines.awaitCancellation() }
        assertTrue(kotlinx.coroutines.withTimeout(10_000) { access.erase() })
        assertFalse(access.connected())
    }

    @Test fun sheetAndEmptyResults() = runBlocking {
        val ticket = ask()
        model.connect { fail() }
        model.leave()
        model.resume()
        assertEquals(Requesting(ticket), state)
        model.answer(ticket, emptySet())
        model.resume()
        assertEquals(Denied, state)
        reader.allowed = setOf(Metric.sleep)
        model.refresh()
        assertEquals(reader.allowed, (state as NothingFound).grants)
    }

    @Test fun grantLostDuringReadOrAtLastCheck() = runBlocking {
        reader.beforeRead = { reader.allowed = steps }
        connect(all)
        assertEquals(steps, (state as Showing).grants)
        reader.beforeRead = { reader.allowed = emptySet() }
        model.refresh()
        assertEquals(Denied, state)
        reader.allowed = all
        reader.beforeRead = { reader.check = { all - steps } }
        model.refresh()
        assertEquals(all - steps, (state as NothingFound).grants)
        reader.check = { throw SecurityException() }
        model.refresh()
        assertEquals(Denied, state)
    }

    @Test fun failureKeepsGrantsAndRetryChecksAgain() = runBlocking {
        reader.beforeRead = { error("provider") }
        connect(steps)
        assertEquals(steps, (state as Failed).grants)
        assertEquals(Failure.Read, (state as Failed).reason)
        reader.check = { error("provider") }
        model.refresh()
        assertEquals(steps, (state as Failed).grants)
        assertEquals(Failure.Permission, (state as Failed).reason)
        reader.check = { it }
        reader.beforeRead = {}
        model.refresh()
        assertTrue(state is Showing)
    }

    @Test fun leaveDuringChecksAndReads() = runBlocking {
        val status = CompletableDeferred<Unit>()
        reader.beforeStatus = { status.await() }
        model.resume()
        assertTrue(state is Checking)
        model.leave()
        status.complete(Unit)
        assertEquals(Away, state)
        val read = CompletableDeferred<Unit>()
        reader.beforeRead = { withContext(NonCancellable) { read.await() } }
        connect(steps)
        assertTrue(state is Reading)
        model.leave()
        read.complete(Unit)
        assertEquals(Away, state)
        model.resume()
        assertTrue(state is Showing)
    }

    @Test fun failedAvailabilityAndFailedLaunch() {
        reader.beforeStatus = { error("provider") }
        model.resume()
        assertEquals(Failure.Availability, (state as Failed).reason)
        reader.beforeStatus = {}
        model.refresh()
        model.connect { error("sheet") }
        assertEquals(Failure.Permission, (state as Failed).reason)
        assertFalse(access.connected())
    }

    @Test fun sleepStaysInsideTheGrant() {
        val stage = SleepStage(point.at, Instant.now(), 0)
        val session = SleepSession(stage.start, stage.end, null, listOf(stage))
        val sleep = Readings(emptyMap(), listOf(session))
        assertFalse(sleep.empty())
        assertTrue(sleep.only(steps).empty())
        assertEquals("SleepStage", stage.toString())
        assertEquals("SleepSession", session.toString())
        assertEquals("Readings", sleep.toString())
    }

    @Test fun eraseWhileReadingEvenIfRevokeFails() = runBlocking {
        val late = CompletableDeferred<Unit>()
        reader.beforeRead = { withContext(NonCancellable) { late.await() } }
        connect(steps)
        assertTrue(state is Reading)
        val second = window()
        second.resume()
        assertTrue(second.state.value is Reading)
        reader.beforeRevoke = {
            assertFalse(access.connected())
            assertTrue(state is Reading)
            throw SecurityException()
        }
        generation++
        assertTrue(access.erase())
        late.complete(Unit)
        assertEquals(NotConnected, state)
        assertEquals(NotConnected, second.state.value)
        assertEquals(steps, reader.allowed)
        val restart = window()
        restart.resume()
        assertEquals(NotConnected, restart.state.value)
    }

    @Test fun eraseWhileAskingAndOldAnswerAfterAnotherTap() = runBlocking {
        val old = ask()
        generation++
        assertTrue(access.erase())
        val current = ask()
        model.answer(old, reader.request(all))
        model.resume()
        assertEquals(Requesting(current), state)
        assertFalse(access.connected())
        model.answer(current, steps)
        generation++
        model.resume()
        assertEquals(NotConnected, state)
        assertFalse(access.connected())
        connect(steps)
        erasures.emit(Unit)
        assertEquals(NotConnected, state)
    }
}
