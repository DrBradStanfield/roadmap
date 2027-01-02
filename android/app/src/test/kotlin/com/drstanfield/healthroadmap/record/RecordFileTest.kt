package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.record.RecordResult.Absent
import com.drstanfield.healthroadmap.record.RecordResult.DidNotLoad
import com.drstanfield.healthroadmap.record.RecordResult.NotSaved
import com.drstanfield.healthroadmap.record.RecordResult.Reason
import com.drstanfield.healthroadmap.record.RecordResult.Record
import com.drstanfield.healthroadmap.record.RecordResult.Saved
import com.drstanfield.healthroadmap.record.RecordResult.WrittenNotConfirmed
import java.io.Closeable
import java.io.File
import java.io.FileDescriptor
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val OLD = """{"old":"é"}"""
private const val NEW = """{"new":"心 longer than one write"}"""
private const val RECORD = "health-roadmap.json"
private const val TEMPORARY = ".health-roadmap.json.tmp"

class RecordFileTest {
    private val folder = File("/data/no_backup/Record")

    private fun disk(record: String? = null) = FakeDisk().apply { record?.let { files[RECORD] = it.encodeToByteArray() } }

    private fun FakeDisk.file() = RecordFile(folder, this)

    private fun words(result: RecordResult): String = when (result) {
        is Record -> result.text
        is NotSaved -> "not saved: ${words(result.onDisk)}"
        else -> result.toString()
    }

    private val swap = listOf("lock", "read $RECORD", "create $TEMPORARY", "write", "sync $TEMPORARY", "close $TEMPORARY",
        "rename $TEMPORARY $RECORD", "open Record", "sync Record", "close Record", "unlock")

    @Test
    fun aSaveSyncsTheBytesThenRenamesThenSyncsTheFolder() {
        val disk = disk(OLD)
        assertEquals(Saved, disk.file().replace(NEW, over = OLD))
        assertEquals(swap, disk.log.distinctRuns())
        assertTrue("one write took every byte", disk.log.count { it == "write" } > 1)
        assertEquals(NEW, disk.text())
    }

    @Test
    fun theFirstSaveSyncsTheFoldersAboveItFirst() {
        val disk = disk()
        assertEquals(Saved, disk.file().create(NEW))
        val above = listOf("mkdir Record") + listOf("no_backup", "data").flatMap { listOf("open $it", "sync $it", "close $it") }
        assertEquals(above + swap, disk.log.distinctRuns())
    }

    @Test
    fun aFailureAtAnyStepAnswersWhatIsOnDisk() {
        for (old in listOf(OLD, null)) for (lasting in listOf(false, true)) {
            val save = { disk: FakeDisk -> if (old == null) disk.file().create(NEW) else disk.file().replace(NEW, over = OLD) }
            val steps = disk(old).also { save(it) }.log.count { it != "unlock" }
            for (step in 0 until steps) {
                val disk = disk(old).apply { fails = { if (lasting) it >= step else it == step } }
                val result = save(disk)
                val at = "$old, step $step, lasting $lasting: ${words(result)}"
                val renamed = disk.log.any { it.startsWith("rename") }
                assertEquals(at, if (renamed) NEW else old, disk.text())
                when (result) {
                    Saved -> assertTrue(at, renamed && disk.log.lastIndexOf("sync Record") > disk.log.indexOfFirst { it.startsWith("rename") })
                    WrittenNotConfirmed -> assertTrue(at, renamed && lasting)
                    is NotSaved -> {
                        assertFalse(at, renamed)
                        val seen = if (lasting || disk.failed == "read $RECORD") DidNotLoad.toString() else old ?: Absent.toString()
                        assertEquals(at, seen, words(result.onDisk))
                        if (!lasting) assertNull(at, disk.files[TEMPORARY])
                    }
                    else -> throw AssertionError(at)
                }
            }
        }
    }

    @Test
    fun aWriteThatTakesNoBytesIsNotSaved() {
        val disk = disk(OLD).apply { mostAtOnce = 0 }
        assertEquals("not saved: $OLD", words(disk.file().replace(NEW, over = OLD)))
        assertEquals(setOf(RECORD), disk.files.keys)
    }

    @Test
    fun aSaveSaysWhenThePhoneIsFull() {
        for (step in listOf("mkdir Record", "lock", "create $TEMPORARY", "write", "sync $TEMPORARY")) for (full in listOf(true, false)) {
            val disk = disk().apply { failing[step] = 1; this.full = full }
            assertEquals(step, if (full) Reason.Full else Reason.Other, (disk.file().create(NEW) as NotSaved).reason)
        }
        val there = disk(OLD).apply { full = true }
        assertEquals(Reason.Other, (there.file().create(NEW) as NotSaved).reason)
    }

    @Test
    fun aFolderSyncThatFailsOnceIsTriedAgainAndTwiceIsNotConfirmed() {
        for ((failures, answer) in listOf(1 to Saved, 2 to WrittenNotConfirmed)) {
            val disk = disk(OLD).apply { failing["sync Record"] = failures }
            assertEquals(answer, disk.file().replace(NEW, over = OLD))
            assertEquals(2, disk.log.count { it == "open Record" })
            assertEquals(NEW, disk.text())
        }
    }

    @Test
    fun aRenameThatLandsAndStillFailsIsSaved() {
        val disk = disk(OLD).apply { renameThrowsAfter = true }
        assertEquals(Saved, disk.file().replace(NEW, over = OLD))
        assertEquals("sync Record", disk.log.last { it.startsWith("sync") })
    }

    @Test
    fun createNeverReplacesAndReplaceNeedsARecordItCanRead() {
        val there = disk(OLD)
        assertEquals("not saved: $OLD", words(there.file().create(NEW)))
        assertEquals(OLD, there.text())

        val nothing = disk()
        assertEquals("not saved: Absent", words(nothing.file().replace(NEW, over = OLD)))
        assertNull(nothing.text())

        val bad = disk().apply { files[RECORD] = byteArrayOf(0x7b, 0xff.toByte()) }
        assertEquals("not saved: Damaged", words(bad.file().replace(NEW, over = OLD)))
        assertEquals("not saved: Damaged", words(bad.file().create(NEW)))
        assertEquals(listOf(0x7b, 0xff.toByte()), bad.files[RECORD]!!.toList())
    }

    @Test
    fun aSaveMadeFromAnOlderTextIsNotSaved() {
        val disk = disk("another writer's")
        assertEquals("not saved: another writer's", words(disk.file().replace(NEW, over = OLD)))
        assertEquals("another writer's", disk.text())
    }

    @Test
    fun theUnitChoicesAreKeptBesideTheRecord() {
        val disk = disk(OLD)
        assertNull(disk.file().unitChoices())
        assertTrue(disk.file().keepUnitChoices("{}"))
        assertEquals("{}", disk.file().unitChoices())
        disk.failing["rename .unit-choices.json.tmp unit-choices.json"] = 1
        assertFalse(disk.file().keepUnitChoices("[]"))
        assertEquals("{}", disk.file().unitChoices())
        assertEquals(OLD, disk.text())
    }

    @Test
    fun theFirstRunIsOverOnlyOnceTheFolderIsSyncedWithoutItsMark() {
        val disk = disk(OLD)
        assertFalse(disk.file().firstRunUnderWay())
        assertTrue(disk.file().beginFirstRun())
        disk.failing["read first-run"] = 1
        assertTrue("a mark that cannot be read", disk.file().firstRunUnderWay())
        for (step in listOf("lock", "remove first-run")) {
            disk.failing[step] = 1
            assertFalse(step, disk.file().endFirstRun())
            assertTrue(step, disk.file().firstRunUnderWay())
        }
        disk.failing["sync Record"] = 2
        assertFalse(disk.file().endFirstRun())
        assertTrue(disk.file().endFirstRun())
        assertFalse(disk.file().firstRunUnderWay())
    }

    @Test
    fun aTextThatIsNotWholeUnicodeIsRefused() {
        val disk = disk(OLD)
        assertEquals("not saved: $OLD", words(disk.file().replace("half a pair \uD83D", over = OLD)))
        assertEquals(OLD, disk.text())
    }

    @Test
    fun twoThreadsCreatingAtOnceLeaveTheFirstOnesRecord() {
        val disk = disk().apply { slowRename = true }
        val pool = Executors.newFixedThreadPool(2)
        val results = pool.invokeAll(listOf("first", "second").map { Callable { it to RecordFile(folder, disk).create(it) } }).map { it.get() }
        pool.shutdown()
        val winner = results.single { it.second == Saved }.first
        assertEquals("not saved: $winner", words(results.single { it.second != Saved }.second))
        assertEquals(winner, disk.text())
    }

    @Test
    fun theDeviceIdIsMadeOnceAndIsNotSharedByTwoPhones() {
        val phone = disk()
        val id = phone.file().deviceId()
        assertTrue("$id", id!!.matches(Regex("android-[0-9a-f-]{36}")))
        assertEquals(id, phone.file().deviceId())
        assertTrue("sync Record" in phone.log)
        assertFalse(id == disk().file().deviceId())
    }

    @Test
    fun aDamagedDeviceIdIsReplacedOnce() {
        for (bytes in listOf(ByteArray(0), "damaged".encodeToByteArray(), byteArrayOf(0xff.toByte()))) {
            val disk = disk().apply { files["device-id"] = bytes }
            val id = disk.file().deviceId()
            assertTrue("$id", id!!.matches(Regex("android-[0-9a-f-]{36}")))
            assertEquals(id, disk.files["device-id"]!!.decodeToString())
            assertEquals(id, disk.file().deviceId())
        }
    }

    @Test
    fun aDeviceIdThatCannotBeReadIsKept() {
        val disk = disk().apply { files["device-id"] = "damaged".encodeToByteArray(); failing["read device-id"] = 1 }
        assertNull(disk.file().deviceId())
        assertEquals("damaged", disk.files["device-id"]!!.decodeToString())
    }

    @Test
    fun cleanUpRemovesOnlyItsOwnTemporaryFilesUnderTheLockUnread() {
        val disk = disk(OLD)
        val kept = listOf("someone-elses.tmp", ".other.json.tmp", RECORD, "device-id")
        val obsolete = listOf("sync-pin", ".sync-pin.tmp", "sync-pin-google-drive", ".sync-pin-google-drive.tmp")
        (kept + obsolete + listOf(TEMPORARY, ".device-id.tmp", ".unit-choices.json.tmp", ".first-run.tmp", ".reminders.tmp") + SyncFile.entries.map { ".${it.fileName}.tmp" }).forEach { disk.files.getOrPut(it) { ByteArray(1) } }
        disk.failing["remove $TEMPORARY"] = 1
        disk.file().cleanUp()
        assertEquals((kept + TEMPORARY).toSet(), disk.files.keys)
        disk.file().cleanUp()
        assertEquals(kept.toSet(), disk.files.keys)
        val steps = listOf("lock", "remove $TEMPORARY", "remove .device-id.tmp", "remove .unit-choices.json.tmp", "remove .first-run.tmp", "remove .reminders.tmp", "remove .chat-history.json.tmp", "remove .chat-erase.tmp", "remove .tour.tmp", "remove .prompts.tmp", "remove .engine-restart.tmp") +
            SyncFile.entries.map { "remove .${it.fileName}.tmp" } + obsolete.map { "remove $it" } + "unlock"
        assertEquals(steps, disk.log.takeLast(steps.size))
        assertFalse(disk.log.any { it.startsWith("read") })
    }

    @Test
    fun noAnswerPrintsTheRecord() {
        for (result in listOf(Record(OLD), NotSaved(Record(OLD)))) assertFalse(OLD in result.toString())
    }

    private fun List<String>.distinctRuns() = filterIndexed { at, step -> at == 0 || step != this[at - 1] }
}

/** One folder in memory. A step that fails is not logged and changes nothing. */
internal class FakeDisk : Disk {
    val files = mutableMapOf<String, ByteArray>()
    val log = mutableListOf<String>()
    var fails: (Int) -> Boolean = { false }
    val failing = mutableMapOf<String, Int>()
    var failed: String? = null
    var full = false
    var mostAtOnce = 7
    var renameThrowsAfter = false
    var slowRename = false
    private var steps = 0
    private val names = mutableMapOf<FileDescriptor, String>()

    fun text() = files[RECORD]?.decodeToString()

    @Synchronized
    private fun step(name: String) {
        val left = failing[name] ?: 0
        if (left > 0) failing[name] = left - 1
        if (fails(steps++) || left > 0) {
            failed = name
            throw IOException(name)
        }
        log += name
    }

    private fun open(file: File) = FileDescriptor().also { names[it] = file.name }

    override fun makeFolder(folder: File) = step("mkdir ${folder.name}")
    override fun lock(file: File): Closeable = step("lock").let { Closeable { log += "unlock" } }
    override fun read(file: File): ByteArray? = step("read ${file.name}").let { files[file.name] }
    override fun create(file: File): FileDescriptor = step("create ${file.name}").let { files[file.name] = ByteArray(0); open(file) }
    override fun openFolder(folder: File): FileDescriptor = step("open ${folder.name}").let { open(folder) }
    override fun write(open: FileDescriptor, bytes: ByteArray, from: Int, count: Int): Int {
        step("write")
        val some = minOf(count, mostAtOnce)
        files[names.getValue(open)] = files.getValue(names.getValue(open)) + bytes.copyOfRange(from, from + some)
        return some
    }
    override fun sync(open: FileDescriptor) = step("sync ${names[open]}")
    override fun close(open: FileDescriptor) = step("close ${names[open]}")
    override fun rename(from: File, to: File) {
        step("rename ${from.name} ${to.name}")
        if (slowRename) Thread.sleep(200)
        files[to.name] = files.remove(from.name)!!
        if (renameThrowsAfter) throw IOException("rename")
    }
    override fun remove(file: File) {
        step("remove ${file.name}")
        files.remove(file.name)
    }
    override fun isFull(error: Exception) = full
}
