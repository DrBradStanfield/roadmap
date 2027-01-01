package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.record.RecordResult.Reason
import com.drstanfield.healthroadmap.record.RecordResult.Record
import com.drstanfield.healthroadmap.record.RecordResult.Saved
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private const val OLD = """{"old":1}"""
private const val NEW = """{"new":1}"""
private const val RECORD = "health-roadmap.json"

/** The phone's port for a connected engine, over a disk in memory (US-83 AC6 and AC21). */
class CloudFilesTest {
    private val disk = FakeDisk()
    private val file = RecordFile(File("/data/no_backup/Record"), disk)
    private val port = CloudFiles(file)

    private fun put(name: String, text: String) = disk.files.put(name, text.encodeToByteArray())
    private fun held(name: String) = disk.files[name]?.decodeToString()

    private fun linked(provider: String = "dropbox", account: String = "dbid:made-up") {
        put("sync-provider", provider)
        put("sync-account", account)
    }

    @Test
    fun aCopyCountsOnlyItsOwnLastConfirmedWrite() {
        val written = CopyEvent.Written(Saved, NEW)
        val states = listOf(Copy.Idle, Copy.Waiting, Copy.Saved(OLD))
        for ((event, expected) in listOf(
            CopyEvent.Begin to List(3) { Copy.Waiting },
            CopyEvent.End to List(3) { Copy.Idle },
            CopyEvent.Written(RecordResult.WrittenNotConfirmed, NEW) to listOf(Copy.Idle, Copy.Waiting, Copy.Waiting),
            written to listOf(Copy.Idle, NEW, NEW),
        )) assertEquals(expected, states.map { transition(it, event).let { next -> (next as? Copy.Saved)?.text ?: next } })
    }

    @Test
    fun disconnectNeedsAConfirmedCopyAndAnUnchangedFileAndMark() = runBlocking {
        for (stop in listOf("missing", "changed", "remove", "mark", "hint", "done")) {
            disk.files.clear()
            linked()
            put(RECORD, OLD)
            val checked = port.copyDown {
                port.read()
                if (stop != "missing") assertNull(port.write(NEW))
                true
            }
            if (stop == "missing") assertEquals(OLD, checked?.text)
            if (stop == "changed") put(RECORD, OLD)
            if (stop == "remove") disk.failing["remove sync-provider"] = 1
            if (stop == "mark") port.pending("set")
            put("sync-drive-hint", "hint")
            if (stop == "hint") disk.failing["remove sync-drive-hint"] = 1
            assertEquals(stop, stop in listOf("missing", "hint", "done"), checked != null && port.disconnect(checked))
            assertEquals(stop, stop !in listOf("missing", "hint", "done"), port.link() is Link.Connected)
            if (stop == "hint") {
                assertEquals("hint", held("sync-drive-hint"))
                port.clearLeftovers()
            }
            if (port.link() == Link.None) assertNull(held("sync-drive-hint"))
            else assertEquals("hint", held("sync-drive-hint"))
        }
    }

    @Test
    fun aFailedReadBackKeepsTheLinkAndPendingEdit() = runBlocking {
        linked()
        put(RECORD, OLD)
        port.pending("set")
        val checked = checkNotNull(port.copyDown { true })
        disk.failing["read $RECORD"] = 1
        assertFalse(port.disconnect(checked))
        assertTrue(port.link() is Link.Connected)
        assertTrue(port.pending("get") > 0)
        assertEquals(OLD, port.read())
    }

    @Test
    fun aPendingEditCanLeaveWithItsReadBackCopy() = runBlocking {
        linked()
        put(RECORD, OLD)
        port.pending("set")
        val checked = checkNotNull(port.copyDown { true })
        assertTrue(port.disconnect(checked))
        assertEquals(OLD, port.read())
        assertEquals(0, port.pending("get"))
        assertEquals(Kept.YES, port.connect("dropbox", "another", true) { true })
    }

    @Test
    fun aClosedEditRestoresTheEarlierMarkOnRefusalAndOutlivesAnEarlierClear() {
        put(RECORD, OLD)
        assertTrue(port.replace(NEW, NEW) is RecordResult.NotSaved)
        assertEquals(0, port.pending("get"))
        val earlier = port.pending("set")
        assertTrue(port.replace(NEW, NEW) is RecordResult.NotSaved)
        assertEquals(earlier, port.pending("get"))
        disk.failing["write"] = 1
        assertTrue(port.replace(NEW, OLD) is RecordResult.NotSaved)
        assertEquals(OLD, held(RECORD))
        assertEquals(Saved, port.replace(NEW, OLD))
        assertTrue(port.pending("clear-if:$earlier") > earlier)
        assertEquals(NEW, held(RECORD))
    }

    @Test
    fun aWriteLandsOnlyOverWhatTheLastReadFound() {
        put(RECORD, OLD)
        assertEquals(OLD, port.read())
        assertEquals(Saved, file.replace("an edit", over = OLD))
        assertEquals(Reason.Other, port.write(NEW))
        assertEquals("an edit", held(RECORD))
        assertEquals("an edit", port.read())
        assertNull(port.write(NEW))
        assertEquals(NEW, held(RECORD))
    }

    @Test
    fun aWriteNeedsAReadOfItsOwn() {
        put(RECORD, OLD)
        assertEquals(Reason.Other, port.write(NEW))
        port.read()
        assertNull(port.write(NEW))
        assertEquals(Reason.Other, port.write(OLD))
        assertEquals(NEW, held(RECORD))
    }

    @Test
    fun aWriteAfterNoRecordMakesOneAndNeverReplacesOne() {
        assertNull(port.read())
        assertNull(port.write(NEW))
        assertEquals(NEW, held(RECORD))
        disk.files.remove(RECORD)
        assertEquals("a removed record does not come back", Reason.Other, port.write(NEW))
        assertNull(held(RECORD))
        assertNull(port.read())
        put(RECORD, OLD)
        assertEquals(Reason.Other, port.write(NEW))
        assertEquals(OLD, held(RECORD))
    }

    @Test
    fun aRecordThatCannotBeReadIsNeverWrittenOver() {
        for (spoil in listOf({ disk.failing["read $RECORD"] = 1 }, { disk.files[RECORD] = byteArrayOf(0x7b, 0xff.toByte()) })) {
            put(RECORD, OLD)
            spoil()
            val bytes = disk.files[RECORD]!!.toList()
            assertThrows(IllegalStateException::class.java) { port.read() }
            assertEquals(Reason.Other, port.write(NEW))
            assertEquals(bytes, disk.files[RECORD]!!.toList())
        }
    }

    @Test
    fun aFullPhoneSaysSoAndAnUnconfirmedWriteHasLanded() {
        put(RECORD, OLD)
        port.read()
        disk.full = true
        disk.failing["write"] = 1
        assertEquals(Reason.Full, port.write(NEW))
        assertEquals(OLD, held(RECORD))
        port.read()
        disk.failing["sync Record"] = 2
        assertNull(port.write(NEW))
        assertEquals(NEW, held(RECORD))
    }

    @Test
    fun removeTakesOnlyTheRecord() {
        put(RECORD, OLD)
        linked()
        port.pending("set")
        port.remove()
        assertEquals(setOf("sync-provider", "sync-account", "sync-pending"), disk.files.keys)
        port.remove()
    }

    @Test
    fun theMarkerClearsOnlyTheGenerationItNames() {
        assertEquals(0, port.pending("get"))
        assertEquals(1, port.pending("set"))
        assertEquals(2, port.pending("set"))
        assertEquals(2, port.pending("clear-if:1"))
        assertEquals(2, port.pending("get"))
        assertEquals(0, port.pending("clear-if:2"))
        assertNull(held("sync-pending"))
        assertEquals("a cleared number is never used again", 3, port.pending("set"))
        assertEquals("a launch reads it back", 3, CloudFiles(file).pending("get"))
    }

    @Test
    fun aFailedClearStillAnswersTheGeneration() {
        port.pending("set")
        port.pending("set")
        disk.failing["remove sync-pending"] = 1
        assertEquals(2, port.pending("clear-if:2"))
        assertEquals(2, port.pending("get"))
        assertEquals(0, port.pending("clear-if:2"))
    }

    @Test
    fun aMarkerThatCannotBeReadSaysAChangeWaits() {
        for (text in listOf("", "3 and more", "[]")) {
            put("sync-pending", text)
            assertEquals(text, 1, port.pending("get"))
        }
        disk.failing["read sync-pending"] = 1
        assertEquals(1, port.pending("get"))
    }

    @Test
    fun aMarkOrACleanRecordLiftsARefusal() {
        val old = Record(OLD)
        val next = Record(NEW)
        val states = listOf(CloudWrite.Allowed(old), CloudWrite.Blocked(old))
        val used = RecordResult.DidNotLoad
        val rows = listOf(
            WriteEvent.Read(next) to listOf(CloudWrite.Allowed(next), CloudWrite.Blocked(next)),
            WriteEvent.Used to listOf(CloudWrite.Allowed(used), CloudWrite.Blocked(used)),
            WriteEvent.MarkFailed to listOf(CloudWrite.Blocked(old), CloudWrite.Blocked(old)),
            WriteEvent.Clean to listOf(CloudWrite.Allowed(old), CloudWrite.Allowed(old)),
            WriteEvent.Marked to listOf(CloudWrite.Allowed(old), CloudWrite.Allowed(old)),
        )
        for ((event, expected) in rows) {
            val actual = states.map { transition(it, event) }
            assertEquals(expected.map { it::class to it.over }, actual.map { it::class to it.over })
        }
    }

    @Test
    fun aChangeThatCannotBeMarkedIsNotWritten() {
        put(RECORD, OLD)
        port.read()
        disk.failing["create .sync-pending.tmp"] = 1
        port.pending("set")
        assertEquals(Reason.Other, port.write(NEW))
        assertEquals(OLD, port.read())
        assertEquals(Reason.Other, port.write(NEW))
        assertEquals(OLD, held(RECORD))
        port.pending("set")
        port.read()
        assertNull(port.write(NEW))
    }

    private fun failMark() {
        put(RECORD, OLD)
        port.read()
        disk.full = true
        disk.failing["create .sync-pending.tmp"] = 1
        port.pending("set")
        assertEquals(Reason.Other, port.write(NEW))
        disk.full = false
    }

    @Test
    fun aCloudSaveAfterAFullDiskLetsThePhoneCopyBeWrittenAgain() {
        val pending = port.pending("set")
        failMark()
        assertEquals(pending, port.pending("get"))
        assertEquals(pending, port.pending("clear-if:0"))
        disk.failing["remove sync-pending"] = 1
        assertEquals(pending, port.pending("clear-if:$pending"))
        assertEquals(OLD, port.read())
        assertEquals(Reason.Other, port.write(NEW))
        assertEquals(0, port.pending("clear-if:$pending"))
        assertEquals(Reason.Other, port.write(NEW))
        assertEquals(OLD, port.read())
        assertNull(port.write(NEW))
        assertEquals(NEW, held(RECORD))
    }

    @Test
    fun aCleanPhoneNeedsNoNewMarkAfterAFullDisk() {
        failMark()
        assertEquals(0, port.pending("get"))
        assertEquals(OLD, port.read())
        assertNull(port.write(NEW))
    }

    @Test
    fun anOlderLinkBelongsToDropbox() = runBlocking {
        linked()
        put("sync-pending", """{"generation":1,"erase":{"provider":"dropbox","account":"dbid:made-up","state":"owed"}}""")
        assertEquals("owed", port.pendingErase(null, null))
        assertEquals("", port.pendingErase("", "owed"))
        assertEquals(0, port.pending("clear-if:1"))
        put(RECORD, OLD)
        assertEquals("dropbox", (port.link() as Link.Connected).provider)
        for ((provider, account) in listOf("dropbox" to "dbid:made-up", "google-drive" to "second")) {
            linked(provider, account)
            assertTrue(port.disconnect(checkNotNull(port.copyDown { true })))
        }
    }

    @Test
    fun theSameAccountTextCannotMoveAnEraseBetweenProviders() {
        for ((owner, other) in listOf("dropbox" to "google-drive", "google-drive" to "dropbox")) {
            disk.files.clear()
            linked(owner)
            port.pending("set")
            assertEquals("owed", port.pendingErase("owed", ""))
            linked(other)
            assertFalse(port.canUse(port.link() as Link.Connected))
            assertEquals("", port.pendingErase(null, null))
            assertEquals("", port.pendingErase("other", ""))
            linked(owner)
            assertEquals("owed", CloudFiles(file).pendingErase(null, null))
        }
    }

    @Test
    fun anOwedEraseIsHeldForItsOwnAccountAndGoesWithTheMarker() {
        linked()
        assertEquals("nothing waits", "", port.pendingErase("owed", ""))
        port.pending("set")
        assertEquals("owed", port.pendingErase("owed", ""))
        assertEquals("another state is there", "owed", port.pendingErase("later", ""))
        assertEquals("later", port.pendingErase("later", "owed"))
        assertEquals("a later change keeps it", 2, port.pending("set"))
        assertEquals("later", CloudFiles(file).pendingErase(null, null))

        put("sync-account", "dbid:another")
        assertEquals("", port.pendingErase(null, null))
        assertEquals("", port.pendingErase("theirs", ""))
        disk.files.remove("sync-provider")
        assertEquals("", port.pendingErase(null, null))
        linked()
        assertEquals("later", port.pendingErase(null, null))

        assertEquals("", port.pendingErase("", "later"))
        assertEquals("", port.pendingErase("again", "later"))
        assertEquals("again", port.pendingErase("again", ""))
        port.pending("clear-if:2")
        port.pending("set")
        assertEquals("", port.pendingErase(null, null))
    }

    @Test
    fun anUnreadableFirstConnectMarkCannotBecomeAnUnguardedOpen() {
        linked()
        put("sync-first-connect", "dropbox")
        disk.failing["read sync-first-connect"] = 1
        assertEquals(Link.DidNotLoad, port.link())
        assertTrue((port.link() as Link.Connected).firstConnect)
    }

    @Test
    fun recoveryRequiresAbsenceUnderTheLockUS83AC55() {
        for (step in listOf("missing", "record", "read", "pending", "erase", "checking", "first", "chat")) {
            disk.files.clear()
            linked()
            put("sync-first-connect", "dropbox")
            val saved = port.link() as Link.Connected
            when (step) {
                "record" -> put(RECORD, OLD)
                "read" -> disk.failing["read $RECORD"] = 1
                "pending" -> port.pending("set")
                "erase" -> put("sync-counted", "?")
                "checking" -> {
                    assertTrue(file.look(EraseLook.Shown(EraseWatch.Counted(0, ""))))
                    assertTrue(file.look(EraseLook.Begin))
                }
                "first" -> disk.files.remove("sync-first-connect")
                "chat" -> put("chat-erase", "")
            }
            assertEquals(step, step == "missing", port.leaveRecovery(saved))
            assertEquals(step, step == "missing", port.link() == Link.None)
        }
    }

    @Test
    fun rememberBeforeRemovingTheMarkUS83AC56() {
        for (step in listOf("rename .sync-history.tmp sync-history", "open Record", "remove sync-first-connect")) {
            disk.files.clear()
            linked()
            put("sync-first-connect", "dropbox")
            disk.failing[step] = 2
            assertFalse(step, file.remember("dropbox"))
            assertTrue(step, (port.link() as Link.Connected).firstConnect)
            disk.failing.clear()
            assertTrue(file.remember("dropbox"))
            assertEquals("dropbox", held("sync-history"))
            assertFalse((port.link() as Link.Connected).firstConnect)
        }
    }

    @Test
    fun theProviderGoesLast() {
        assertEquals(Kept.YES, port.connect("dropbox", "dbid:made-up", firstConnect = true) { true.also { disk.log += "tokens" } })
        val steps = disk.log.filter { it == "tokens" || it.startsWith("rename") }.map { it.substringAfterLast(' ') }
        assertEquals(listOf("sync-account", "tokens", "sync-first-connect", "sync-provider"), steps)
        val link = port.link() as Link.Connected
        assertEquals(listOf("dropbox", "dbid:made-up", true), listOf(link.provider, link.account, link.firstConnect))
        assertTrue(file.remember("dropbox"))
        assertFalse((port.link() as Link.Connected).firstConnect)
        assertFalse("dbid:made-up" in "$link")
    }

    @Test
    fun aConnectThatFailsAnywhereIsNotConnected() {
        for (step in listOf("rename .sync-account.tmp sync-account", "tokens", "rename .sync-first-connect.tmp sync-first-connect", "rename .sync-provider.tmp sync-provider")) {
            disk.files.clear()
            if (step != "tokens") disk.failing[step] = 1
            assertEquals(step, Kept.NO, port.connect("dropbox", "dbid:made-up", firstConnect = true) { step != "tokens" })
            assertEquals(step, Link.None, port.link())
            port.clearLeftovers()
            assertEquals(step, emptySet<String>(), disk.files.keys)
        }
    }

    @Test
    fun anotherAccountOrCloudIsRefusedAndTheSameOneSignsInAgain() {
        linked()
        val before = disk.files.mapValues { it.value.toList() }
        val never = { throw AssertionError("tokens were kept") }
        assertEquals(Kept.OTHER_ACCOUNT, port.connect("dropbox", "dbid:another", firstConnect = false, never))
        assertEquals(Kept.OTHER_ACCOUNT, port.connect("google-drive", "dbid:made-up", firstConnect = false, never))
        disk.failing["read sync-provider"] = 1
        assertEquals(Kept.NO, port.connect("dropbox", "dbid:another", firstConnect = false, never))
        disk.failing["read sync-account"] = 1
        assertEquals(Kept.NO, port.connect("dropbox", "dbid:another", firstConnect = false, never))
        assertEquals(before, disk.files.mapValues { it.value.toList() })
        assertEquals(Kept.YES, port.connect("dropbox", "dbid:made-up", firstConnect = false) { true })
    }

    @Test
    fun leftoversGoOnlyWhenNoCloudIsNamed() {
        linked("google-drive", "first")
        put("sync-drive-hint", "hint")
        port.pending("set")
        val all = disk.files.keys.toSet()
        port.clearLeftovers()
        assertEquals(all, disk.files.keys)
        put(RECORD, OLD)
        disk.failing["read sync-provider"] = 1
        port.clearLeftovers()
        assertEquals(all + RECORD, disk.files.keys)
        disk.files.remove("sync-provider")
        put("sync-tokens", "sealed")
        put("sync-attempt", "sealed")
        port.clearLeftovers()
        assertEquals("a browser may still come back", setOf(RECORD, "sync-attempt"), disk.files.keys)
        assertEquals(OLD, (file.read() as Record).text)
    }

    @Test
    fun theFirstConnectIsOfTheCloudOnFile() {
        linked()
        put("sync-first-connect", "google-drive")
        assertFalse((port.link() as Link.Connected).firstConnect)
    }
}
