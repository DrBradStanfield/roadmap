package com.drstanfield.healthroadmap.record

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.record.RecordResult.Absent
import com.drstanfield.healthroadmap.record.RecordResult.Damaged
import com.drstanfield.healthroadmap.record.RecordResult.DidNotLoad
import com.drstanfield.healthroadmap.record.RecordResult.NotSaved
import com.drstanfield.healthroadmap.record.RecordResult.Record
import com.drstanfield.healthroadmap.record.RecordResult.Saved
import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class RecordOnDiskTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val root = File(context.noBackupFilesDir, "RecordOnDiskTest")
    private val folder = File(root, "Record")
    private val record = File(folder, "health-roadmap.json")
    private val file = RecordFile(folder)

    @Before
    fun start() {
        root.deleteRecursively()
        assertTrue(root.mkdir())
    }

    @After
    fun end() {
        root.deleteRecursively()
    }

    @Test
    fun aRecordIsMadeReadAndReplaced() {
        assertEquals(Absent, file.read())
        assertEquals(Saved, file.create("""{"é":1}"""))
        assertEquals(Saved, file.replace("""{"心":2}""", over = """{"é":1}"""))
        assertEquals("""{"心":2}""", (RecordFile(folder).read() as Record).text)
        assertEquals(setOf(".lock", record.name), folder.list()!!.toSet())
    }

    @Test
    fun aLongerFileLeftByAStoppedSaveAddsNothingToTheNext() {
        assertEquals(Saved, file.create("{}"))
        File(folder, ".health-roadmap.json.tmp").writeText("x".repeat(10_000))
        assertEquals(Saved, file.replace("""{"short":1}""", over = "{}"))
        assertEquals("""{"short":1}""", record.readText())
    }

    @Test
    fun aFullPhoneIsKnownByItsErrorNumber() {
        for (full in listOf(OsConstants.ENOSPC, OsConstants.EDQUOT)) {
            assertTrue(PhoneDisk.isFull(ErrnoException("write", full)))
            assertTrue(PhoneDisk.isFull(IOException("open", ErrnoException("open", full))))
        }
        assertFalse(PhoneDisk.isFull(ErrnoException("write", OsConstants.EIO)))
        assertFalse(PhoneDisk.isFull(IOException("write")))
    }

    @Test
    fun theAppsOwnFilesAreInTheNoBackupFolder() {
        val id = RecordFile(context).deviceId()
        assertEquals(id, File(context.noBackupFilesDir, "Record/device-id").readText())
        assertEquals(id, RecordFile(context).deviceId())
    }

    @Test
    fun twoThreadsCreatingAtOnceLeaveOneWholeRecord() {
        val pool = Executors.newFixedThreadPool(2)
        repeat(50) {
            record.delete()
            val texts = listOf("a", "b").map { it.repeat(100_000) }
            val results = pool.invokeAll(texts.map { Callable { it to RecordFile(folder).create(it) } }).map { it.get() }
            val winner = results.single { it.second == Saved }.first
            val loser = results.single { it.second != Saved }.second as NotSaved
            assertTrue(winner == (loser.onDisk as Record).text)
            assertTrue(winner == record.readText())
        }
        pool.shutdown()
    }

    @Test
    fun badUtf8KeepsItsBytes() = keepsItsBytes(byteArrayOf(0x7b, 0xc3.toByte(), 0x28), Damaged)

    // Cut inside the two bytes of é.
    @Test
    fun aFileCutInsideACharacterKeepsItsBytes() = keepsItsBytes("""{"é""".encodeToByteArray().copyOf(3), Damaged)

    // Whole UTF-8, so it reads. That it is not a record is the engine's to say.
    @Test
    fun aTruncatedFileIsNeverCreatedOver() {
        folder.mkdir()
        record.writeText("""{"rows":[""")
        assertEquals("""{"rows":[""", ((file.create("{}") as NotSaved).onDisk as Record).text)
        file.cleanUp()
        assertEquals("""{"rows":[""", record.readText())
    }

    @Test
    fun anUnreadableFileKeepsItsBytes() = keepsItsBytes("""{"rows":[]}""".encodeToByteArray(), DidNotLoad, mode = 0)

    @Test
    fun aFolderInTheFilesPlaceIsKept() {
        record.mkdirs()
        val inside = File(record, "inside").apply { writeText("kept") }
        refusesToSave()
        assertEquals("kept", inside.readText())
        assertTrue(inside.delete())
        refusesToSave()
        assertTrue(record.isDirectory)
    }

    private fun keepsItsBytes(bytes: ByteArray, found: RecordResult.OnDisk, mode: Int = 384) {
        folder.mkdir()
        record.writeBytes(bytes)
        Os.chmod(record.path, mode)
        val before = Os.stat(record.path)
        refusesToSave(found)
        val after = Os.stat(record.path)
        assertEquals(before.st_ino to before.st_mtime, after.st_ino to after.st_mtime)
        Os.chmod(record.path, 384)
        assertArrayEquals(bytes, record.readBytes())
    }

    private fun refusesToSave(found: RecordResult.OnDisk = DidNotLoad) {
        assertEquals(found, file.read())
        assertEquals(found, (file.create("{}") as NotSaved).onDisk)
        assertEquals(found, (file.replace("{}", over = "{}") as NotSaved).onDisk)
        file.cleanUp()
    }
}
