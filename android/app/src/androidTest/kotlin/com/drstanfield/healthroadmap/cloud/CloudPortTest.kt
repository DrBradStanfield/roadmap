package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.bridge.CloudReason
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.record.CountingDisk
import com.drstanfield.healthroadmap.record.Disk
import com.drstanfield.healthroadmap.record.PhoneDisk
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.valueOn
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC6. The shipped engine over the phone's real files and a Dropbox in memory. */
class CloudPortTest {
    private val dropbox = FakeDropbox()
    private val phones = mutableListOf<CloudPhone>()

    private fun phone(name: String, disk: Disk = PhoneDisk) = CloudPhone("CloudPortTest-$name", dropbox, disk).also { phones += it }

    private suspend fun CloudPhone.withRecord(value: Double, day: String) = apply {
        val store = store()
        assertEquals(SaveResult.Saved, store.create())
        assertEquals(SaveResult.Saved, store.save(EngineEdit.Units("si"), store.opened().seen))
        assertEquals(SaveResult.Saved, store.save(weight(value, day), store.opened().seen))
    }

    private fun weights(record: String?, vararg days: String) = days.map { valueOn(record!!, "weight", it) }

    private fun refusal(result: EngineResult<*>) = (result as EngineResult.Failure).failure

    private fun words(result: EngineResult<*>) = (refusal(result) as EngineFailure.Refused).message

    @After
    fun leave() = phones.forEach { it.leave() }

    @Test
    fun twoPhonesJoinAndNothingIsLost() = runBlocking {
        val first = phone("first").withRecord(80.0, "2026-10-01")
        val second = phone("second").withRecord(81.0, "2026-10-02")
        assertTrue(first.open(firstConnect = true) is EngineResult.Answer)
        assertTrue(second.open(firstConnect = true) is EngineResult.Answer)
        assertTrue(first.edit(weight(82.0, "2026-10-03")) is EngineResult.Answer)
        assertTrue(second.edit(weight(83.0, "2026-10-04")) is EngineResult.Answer)
        for (phone in listOf(first, second, first, second)) {
            phone.ask(EngineDoor.CLOUD_FLUSH)
            phone.ask(EngineDoor.CLOUD_REFRESH)
        }
        val days = arrayOf("2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04")
        for (record in listOf(dropbox.record, first.record, second.record)) assertEquals(listOf(80.0, 81.0, 82.0, 83.0), weights(record, *days))
        assertEquals(listOf(0, 0), listOf(first, second).map { it.port.pending("get") })
    }

    @Test
    fun aPhoneToldToKeepItsRecordRefusesAnotherOne() = runBlocking {
        phone("first").withRecord(80.0, "2026-10-01").open(firstConnect = true)
        val cloud = dropbox.record
        val second = phone("second").withRecord(81.0, "2026-10-02")
        val before = second.record
        val refused = refusal(second.open(firstConnect = true, sameRecordOnly = true)) as EngineFailure.Cloud
        assertEquals(CloudReason.DIFFERENT_RECORD, refused.reason)
        assertEquals(listOf(before, cloud), listOf(second.record, dropbox.record))
        assertEquals(0, second.port.pending("get"))
    }

    @Test
    fun anEditBetweenTheEnginesReadAndItsWriteIsKept() = runBlocking {
        val disk = Interrupting()
        val phone = phone("raced", disk).withRecord(80.0, "2026-10-01")
        phone.open(firstConnect = true)
        val raced = "${phone.record} "
        disk.afterRecordIsRead = { assertEquals(RecordResult.Saved, phone.file.replace(raced, over = phone.record)) }
        assertEquals("This phone could not save it, so nothing changed. Try again.", words(phone.edit(weight(81.0, "2026-10-02"))))
        assertEquals(raced, phone.record)
        assertTrue("a change waits", phone.port.pending("get") > 0)

        assertTrue(phone.edit(weight(81.0, "2026-10-02")) is EngineResult.Answer)
        assertEquals(listOf(80.0, 81.0), weights(phone.record, "2026-10-01", "2026-10-02"))
    }

    @Test
    fun editsFromTheStoreAndTheEngineAtOnceAllLand() = runBlocking {
        val phone = phone("busy").withRecord(80.0, "2026-09-30")
        val store = phone.store()
        val seen = store.opened().seen
        phone.open(firstConnect = true)
        val saved = List(12) { at -> async(Dispatchers.IO) { Triple(90.0 + at, "2026-10-%02d".format(at + 1), store.save(weight(90.0 + at, "2026-10-%02d".format(at + 1)), seen) == SaveResult.Saved) } }
        val sent = List(12) { at -> async(Dispatchers.IO) { Triple(110.0 + at, "2026-08-%02d".format(at + 1), phone.edit(weight(110.0 + at, "2026-08-%02d".format(at + 1))) is EngineResult.Answer) } }
        val landed = (saved + sent).awaitAll().filter { it.third }
        assertTrue("${landed.size}", landed.size > 12)
        assertEquals(landed.map { it.first }, weights(phone.record, *landed.map { it.second }.toTypedArray()))
    }

    @Test
    fun aHeldAnswerDoesNotHoldUpAnEdit() = runBlocking {
        val phone = phone("held").withRecord(80.0, "2026-10-01")
        val store = phone.store()
        val seen = store.opened().seen
        phone.open(firstConnect = true)
        val asked = CompletableDeferred<Unit>()
        val go = CompletableDeferred<Unit>()
        dropbox.before = { asked.complete(Unit); go.await(); null }
        val refresh = async { phone.ask(EngineDoor.CLOUD_REFRESH) }
        withTimeout(10_000) {
            asked.await()
            assertEquals(SaveResult.Saved, store.save(weight(81.0, "2026-10-02"), seen))
            assertTrue(phone.edit(weight(82.0, "2026-10-03")) is EngineResult.Answer)
        }
        assertTrue(refresh.isActive)
        go.complete(Unit)
        refresh.await()
        assertEquals(listOf(80.0, 81.0, 82.0), weights(phone.record, "2026-10-01", "2026-10-02", "2026-10-03"))
    }

    @Test
    fun aFullPhoneRefusesTheEditInThePhonesOwnWords() = runBlocking {
        val disk = CountingDisk()
        val phone = phone("full", disk).withRecord(80.0, "2026-10-01")
        phone.open(firstConnect = true)
        val before = phone.record
        disk.isFull = true
        assertEquals("This phone could not save it, so nothing changed. Its storage is full.", words(phone.edit(weight(81.0, "2026-10-02"))))
        disk.isFull = false
        disk.readFails = true
        val unread = words(phone.edit(weight(81.0, "2026-10-02")))
        assertEquals("This phone could not save it, so nothing changed. The record on this phone could not be read.", unread)
        disk.readFails = false
        assertEquals(before, phone.record)
        assertNull(valueOn(dropbox.record!!, "weight", "2026-10-02"))
    }

    @Test
    fun anUnsentEditAndAnUnsentEraseOutliveTheProcess() = runBlocking {
        val phone = phone("offline").withRecord(80.0, "2026-10-01")
        phone.open(firstConnect = true)
        dropbox.before = { HttpReply.Unreached(-1009, "") }
        assertTrue(phone.edit(weight(81.0, "2026-10-02")) is EngineResult.Answer)
        phone.relaunch()
        assertTrue(phone.port.pending("get") > 0)
        dropbox.before = { null }
        phone.open()
        phone.ask(EngineDoor.CLOUD_FLUSH)
        assertEquals(listOf(80.0, 81.0), weights(dropbox.record, "2026-10-01", "2026-10-02"))
        assertEquals(0, phone.port.pending("get"))

        phone.port.connect(DROPBOX, "dbid:made-up", firstConnect = false) { true }
        dropbox.before = { HttpReply.Unreached(-1009, "") }
        val whole = phone.record
        val refused = phone.ask(EngineDoor.CLOUD_ERASE, null, NOW)
        assertTrue("$refused", "\"unreachable\"" in "$refused")
        assertEquals("an erase that cannot read the cloud changes nothing", whole, phone.record)
        dropbox.before = { if (it.url.endsWith("/upload")) HttpReply.Unreached(-1009, "") else null }
        val erase = phone.ask(EngineDoor.CLOUD_ERASE, null, NOW)
        assertTrue("$erase", "\"erased\":true" in "$erase")
        assertNull(valueOn(phone.record, "weight", "2026-10-02"))
        phone.relaunch()
        assertTrue("an erase is owed", phone.port.pendingErase(null, null).isNotEmpty())
        dropbox.before = { null }
        phone.open()
        phone.ask(EngineDoor.CLOUD_FLUSH)
        assertNull(valueOn(dropbox.record!!, "weight", "2026-10-02"))
        assertEquals("", phone.port.pendingErase(null, null))
    }

    /** Runs its work once, right after a read of the record. */
    private class Interrupting : Disk by PhoneDisk {
        var afterRecordIsRead: (() -> Unit)? = null

        override fun read(file: File): ByteArray? = PhoneDisk.read(file).also {
            if (file.name == "health-roadmap.json") afterRecordIsRead?.let { work -> afterRecordIsRead = null; work() }
        }
    }
}
