package com.drstanfield.healthroadmap.record

import android.system.Os
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.record.SaveResult.NotSaved
import com.drstanfield.healthroadmap.record.SaveResult.Refused
import com.drstanfield.healthroadmap.record.SaveResult.Saved
import com.drstanfield.healthroadmap.record.StoreState.Closed
import com.drstanfield.healthroadmap.record.StoreState.NoRecord
import com.drstanfield.healthroadmap.record.StoreState.Why
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** US-83 AC5. What the store makes of the file it finds. */
class OpeningTest {
    private val stage = StoreStage("OpeningTest")
    private val spoken = Locale.getDefault()
    private val zone = TimeZone.getDefault()
    private val anySeen = Seen(0, "si", "nmol/L", emptyMap())

    @After
    fun leave() {
        Locale.setDefault(spoken)
        TimeZone.setDefault(zone)
        stage.clear()
    }

    @Test
    fun aNewerRecordIsKept() = keepsTheFile(changed(StoreStage.sample, "schemaVersion") { JsonPrimitive(99) }.encodeToByteArray(), Why.Newer,
        "Your saved record could not be opened, so nothing will be saved over it. A newer version of this app wrote this record. Update the app to open it.")

    @Test
    fun aTruncatedRecordIsKept() = keepsTheFile(StoreStage.sample.encodeToByteArray().copyOf(900), Why.Damaged,
        "Your saved record could not be opened, so nothing will be saved over it.")

    @Test
    fun aListIsKept() = keepsTheFile("[]".encodeToByteArray(), Why.Damaged,
        "Your saved record could not be opened, so nothing will be saved over it. This file is not a health record.")

    @Test
    fun anEmptyFileIsKept() = keepsTheFile(ByteArray(0), Why.Damaged, "Your saved record could not be opened, so nothing will be saved over it.")

    @Test
    fun badUtf8IsKept() = keepsTheFile(StoreStage.sample.encodeToByteArray() + 0xff.toByte(), Why.DidNotLoad, DID_NOT_LOAD)

    @Test
    fun aFileTheAppMayNotReadIsKept() = keepsTheFile(StoreStage.sample.encodeToByteArray(), Why.DidNotLoad, DID_NOT_LOAD, mode = 0)

    private fun keepsTheFile(bytes: ByteArray, why: Why, words: String, mode: Int = 384) = runBlocking {
        stage.record.writeBytes(bytes)
        Os.chmod(stage.record.path, mode)
        val before = Os.stat(stage.record.path)
        repeat(2) {
            val store = stage.store()
            val closed = store.settled() as Closed
            assertEquals(why to words, closed.why to closed.words)
            assertEquals(words, (store.save(EngineEdit.Add("weight", 80.0, "2026-10-20"), anySeen) as Refused).words)
            assertEquals(words, (store.create() as Refused).words)
            assertEquals(words, (store.chooseUnits("weight", "conventional") as Refused).words)
            assertEquals(closed, store.settled())
        }
        val after = Os.stat(stage.record.path)
        assertEquals(before.st_ino to before.st_mtim.run { tv_sec to tv_nsec }, after.st_ino to after.st_mtim.run { tv_sec to tv_nsec })
        assertEquals(0, stage.disk.recordsWritten)
        Os.chmod(stage.record.path, 384)
        assertArrayEquals(bytes, stage.record.readBytes())
    }

    @Test
    fun movedBloodTestsAreWrittenOnce() = runBlocking {
        stage.record.writeText(beforeTheMove(StoreStage.sample))
        val opened = stage.store().opened().text
        assertEquals(1, stage.disk.recordsWritten)
        assertEquals(opened, stage.record.readText())
        assertEquals(emptyList<Any>(), rows(opened, "ldl"))
        assertEquals(opened, stage.store().opened().text)
        assertEquals(1, stage.disk.recordsWritten)
    }

    @Test
    fun aMoveThatCannotBeWrittenStillOpensAndLandsWithTheNextSave() = runBlocking {
        val old = beforeTheMove(StoreStage.sample)
        stage.record.writeText(old)
        stage.store().opened()
        stage.record.writeText(old)
        stage.disk.isFull = true
        val store = stage.store()
        assertEquals(old, store.opened().text)
        stage.disk.isFull = false
        assertEquals(Saved, store.save(EngineEdit.Add("weight", 80.0, "2026-10-20"), store.opened().seen))
        assertEquals(emptyList<Any>(), rows(stage.record.readText(), "ldl"))
    }

    @Test
    fun withNoRecordTheStoreWritesNoneUntilAsked() = runBlocking {
        val store = stage.store()
        assertEquals(NoRecord, store.settled())
        assertEquals(NotSaved(), store.save(EngineEdit.Units("si"), anySeen))
        assertEquals(NoRecord, store.settled())
        assertFalse(stage.record.exists())
    }

    @Test
    fun aNewRecordIsWrittenOnceInThePhonesUnits() = runBlocking {
        val phones = listOf(
            Triple("en-US", "America/New_York", "conventional"),
            Triple("en-US-u-ms-metric", "America/New_York", "si"),
            Triple("en-NZ-u-ms-ussystem", "Pacific/Auckland", "conventional"),
            Triple("en-NZ", "Pacific/Auckland", "si"),
        )
        phones.forEachIndexed { index, (tag, zone, units) ->
            stage.record.delete()
            Locale.setDefault(Locale.forLanguageTag(tag))
            TimeZone.setDefault(TimeZone.getTimeZone(zone))
            val store = stage.store()
            assertEquals(NoRecord, store.settled())
            assertEquals(Saved, store.create())
            assertEquals(tag, units, units(stage.record.readText()))
            assertEquals(index + 1, stage.disk.recordsWritten)
            assertEquals(NotSaved(), store.create())
            assertEquals(stage.record.readText(), store.opened().text)
            assertEquals(Saved, store.save(EngineEdit.Add("weight", 80.0, "2026-10-20"), store.opened().seen))
            stage.disk.recordsWritten--
        }
    }

    @Test
    fun aNewRecordThatCannotBeWrittenLeavesNoRecord() = runBlocking {
        val store = stage.store()
        store.settled()
        stage.disk.isFull = true
        assertEquals(NotSaved(RecordResult.Reason.Full), store.create())
        assertEquals(NoRecord, store.settled())
        stage.disk.isFull = false
        assertEquals(Saved, store.create())
    }

    private companion object {
        const val DID_NOT_LOAD = "Your saved record did not load, so nothing will be saved over it. Close the app and open it again to try again."
    }
}
