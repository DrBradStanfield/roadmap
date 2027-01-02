package com.drstanfield.healthroadmap.healthconnect

import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.healthconnect.LiveEvent.*
import com.drstanfield.healthroadmap.healthconnect.LiveState.*
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveStateTest {
    private val all = Metric.entries.toSet()
    private val steps = setOf(Metric.steps)
    private val check = Ticket()
    private val sheet = Ticket()
    private val read = Ticket()
    private val next = Ticket()
    private val point = LivePoint(Instant.EPOCH, 0.0)
    private val rows = Readings(mapOf(Metric.steps to listOf(point), Metric.sleep to listOf(point)))
    private val reading = Reading(read, all)
    private val showing = Showing(read, all, rows)
    private val failed = Failed(read, Failure.Read, all)
    private val missing = Availability.Missing.Update

    @Test fun transitionsUS83AC22() {
        assertFalse(BuildConfig.HEALTH_CONNECT)
        val checking = Checking(check)
        val requesting = Requesting(sheet)
        val answered = Answered(sheet, steps)
        val partial = Reading(next, steps)
        val result = Finished(read, all, rows)
        val revoke = Revoked(read, all - steps, next)
        val empty = NothingFound(read, all)
        val states = listOf(NotConnected, Denied, Away, checking, requesting, answered, reading, showing,
            failed, NothingFound(read, all), Unavailable(missing))
        for (state in states) {
            assertEquals(NotConnected, transition(state, Erase))
            assertEquals(Away, transition(state, Leave))
        }
        val cases = listOf(
            Triple(Away, Return(check), checking),
            Triple(checking, Missing(check, missing), Unavailable(missing)),
            Triple(Unavailable(missing), Return(check), checking),
            Triple(checking, Unmarked(check), NotConnected),
            Triple(checking, Permissions(check, all, read), reading),
            Triple(checking, ErrorResult(check, Failure.Availability), Failed(check, Failure.Availability, emptySet())),
            Triple(NotConnected, Connect(sheet), requesting),
            Triple(NothingFound(read, steps), Connect(sheet), Requesting(sheet, steps)),
            Triple(Showing(read, steps, rows), Connect(sheet), Requesting(sheet, steps)),
            Triple(showing, Connect(sheet), showing),
            Triple(Requesting(sheet, steps), Sheet(sheet, emptySet()), Answered(sheet, steps)),
            Triple(Requesting(sheet, steps), Sheet(sheet, setOf(Metric.sleep)), Answered(sheet, steps + Metric.sleep)),
            Triple(requesting, Connect(next), requesting),
            Triple(requesting, Sheet(sheet, steps), answered),
            Triple(requesting, Sheet(next, steps), requesting),
            Triple(answered, Return(check), Checking(check, steps)),
            Triple(answered, Sheet(next, all), answered),
            Triple(NotConnected, Sheet(sheet, steps), NotConnected),
            Triple(requesting, Return(check), requesting),
            Triple(requesting, Permissions(sheet, emptySet(), read), Denied),
            Triple(requesting, Permissions(sheet, steps, next), partial),
            Triple(Denied, Connect(sheet), Denied),
            Triple(Denied, Return(check), checking),
            Triple(reading, Finished(read, emptySet(), rows), Denied),
            Triple(reading, Finished(read, all, Readings(emptyMap())), NothingFound(read, all)),
            Triple(reading, ErrorResult(read, Failure.Read), failed),
            Triple(failed, Return(check), Checking(check, all)),
            Triple(Checking(check, all), ErrorResult(check, Failure.Permission), Failed(check, Failure.Permission, all)),
            Triple(reading, revoke, partial),
            Triple(failed, revoke, Failed(read, Failure.Read, steps)),
            Triple(empty, revoke, NothingFound(read, steps)),
            Triple(partial, revoke, partial),
            Triple(showing, Revoked(read, all, next), Denied),
            Triple(partial, result, partial),
            Triple(Away, result, Away),
            Triple(NotConnected, result, NotConnected),
            Triple(NotConnected, Permissions(sheet, all, read), NotConnected),
            Triple(Requesting(next), Permissions(sheet, all, read), Requesting(next)),
            Triple(Checking(next), Permissions(check, all, read), Checking(next)),
            Triple(partial, ErrorResult(read, Failure.Read), partial),
        )
        for ((state, event, expected) in cases) assertEquals(expected, transition(state, event))
    }

    @Test fun checkedGrantsAndRevocationsRemoveOnlyLostRows() {
        val event = Finished(read, steps, rows)
        val states = listOf(
            transition(reading, event),
            transition(showing, Revoked(read, all - steps, next)),
            transition(Reading(read, steps), Finished(read, all, rows)),
        )
        for (state in states) {
            val shown = state as Showing
            assertEquals(steps, shown.grants)
            assertSame(point, shown.readings[Metric.steps].single())
            assertTrue(shown.readings[Metric.sleep].isEmpty())
            assertEquals("Showing", shown.toString())
        }
        assertEquals("Finished", event.toString())
        assertEquals("Readings", rows.toString())
        assertEquals("LivePoint", point.toString())
    }

    @Test fun fakeRespectsTheWindowAndGrants() = runBlocking {
        val reader = FakeLiveReader(rows, steps)
        assertEquals(Availability.Available, reader.availability())
        assertEquals(steps, reader.request(all))
        val start = Instant.EPOCH
        val end = start.plusSeconds(1)
        assertSame(point, reader.read(steps, start, end)[Metric.steps].single())
        assertTrue(reader.read(steps, start.minusSeconds(1), start).empty())
        reader.revoke()
        assertTrue(reader.grants().isEmpty())
        assertTrue(runCatching { reader.read(steps, start, end) }.exceptionOrNull() is SecurityException)
    }
}
