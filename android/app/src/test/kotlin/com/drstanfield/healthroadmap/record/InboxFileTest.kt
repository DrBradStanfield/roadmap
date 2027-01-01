package com.drstanfield.healthroadmap.record

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC40 */
class InboxFileTest {
    private val disk = FakeDisk()
    private val folder = File("/data/no_backup/Record")
    private val file = RecordFile(folder, disk)
    private val inbox = file.inbox

    @Test fun aStoppedWriteLeavesOneWholeList() {
        assertNull(inbox.load())
        for (step in listOf("write", "sync .inbox.json.tmp", "rename .inbox.json.tmp inbox.json", "sync Record")) {
            inbox.save("old")
            disk.failing[step] = 2
            assertThrows(Exception::class.java) { inbox.save("new list") }
            disk.failing.clear()
            assertEquals(step, if (step == "sync Record") "new list" else "old", inbox.load())
            assertFalse(".inbox.json.tmp" in disk.files)
        }
        disk.failing["read inbox.json"] = 1
        assertThrows(Exception::class.java) { inbox.load() }
        disk.failing["remove inbox.json"] = 1
        assertThrows(Exception::class.java) { inbox.remove() }
        inbox.remove()
        inbox.remove()
        assertNull(inbox.load())
    }

    @Test fun onlyACommittedDisconnectClearsWithdrawal() {
        val cloud = CloudFiles(file)
        inbox.oweOff()
        assertTrue(file.keep(SyncFile.ACCOUNT, "first"))
        assertTrue(cloud.clearLeftovers())
        assertTrue(inbox.owesOff())
        inbox.save("[]")
        assertTrue(file.keep(SyncFile.PROVIDER, "dropbox"))
        inbox.unlink(File(folder, SyncFile.PROVIDER.fileName))
        disk.failing["remove inbox-off"] = 1
        assertFalse(cloud.clearLeftovers())
        assertTrue(inbox.owesOff())
        assertTrue(cloud.clearLeftovers())
        assertFalse(inbox.owesOff())
        assertNull(inbox.load())
        assertTrue(disk.files.isEmpty())
    }

    @Test fun launchKeepsTheListAndDebtUntilCleared() {
        inbox.save("[]")
        inbox.oweOff()
        disk.files[".inbox.json.tmp"] = byteArrayOf(1)
        assertTrue(inbox.cleanUp(erase = false))
        assertFalse(".inbox.json.tmp" in disk.files)
        assertEquals("[]", inbox.load())
        inbox.remove()
        assertTrue(inbox.owesOff())
        inbox.clearOff()
        assertFalse(inbox.owesOff())
    }
}
