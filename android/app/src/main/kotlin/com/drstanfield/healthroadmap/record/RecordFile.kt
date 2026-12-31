package com.drstanfield.healthroadmap.record

import android.content.Context
import com.drstanfield.healthroadmap.record.RecordResult.Absent
import com.drstanfield.healthroadmap.record.RecordResult.Damaged
import com.drstanfield.healthroadmap.record.RecordResult.DidNotLoad
import com.drstanfield.healthroadmap.record.RecordResult.NotSaved
import com.drstanfield.healthroadmap.record.RecordResult.OnDisk
import com.drstanfield.healthroadmap.record.RecordResult.Reason
import com.drstanfield.healthroadmap.record.RecordResult.Record
import com.drstanfield.healthroadmap.record.RecordResult.Saved
import com.drstanfield.healthroadmap.record.RecordResult.WrittenNotConfirmed
import java.io.File
import java.nio.charset.CharacterCodingException
import java.util.UUID

/** Never a data class: its text would print the record. */
sealed interface RecordResult {
    sealed interface OnDisk : RecordResult

    class Record(val text: String) : OnDisk

    data object Absent : OnDisk

    /** The bytes are there and are not text. */
    data object Damaged : OnDisk

    data object DidNotLoad : OnDisk

    data object Saved : RecordResult

    /** The new record is in place, but a power cut may still bring back what was there before. */
    data object WrittenNotConfirmed : RecordResult

    class NotSaved(val onDisk: OnDisk, val reason: Reason = Reason.Other) : RecordResult

    /** Full: the phone has no room left for this app. */
    enum class Reason { Full, Other }
}

private val saving = Any()
private val deviceIdShape = Regex("android-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

/** The person's record and this phone's id. Every call waits on the disk, so none belongs on the main thread. */
class RecordFile internal constructor(private val folder: File, private val disk: Disk = PhoneDisk) {
    constructor(context: Context) : this(File(context.noBackupFilesDir, "Record"))

    private val record = File(folder, "health-roadmap.json")
    private val device = File(folder, "device-id")
    private val choices = File(folder, "unit-choices.json")
    private val firstRun = File(folder, "first-run")

    fun read(): OnDisk = read(record)

    /** Saves only when no record is there. */
    fun create(text: String): RecordResult = save(text, over = null)

    /** Saves only over the very text the new one was made from, so no other writer's save is lost. */
    fun replace(text: String, over: String): RecordResult = replace(text, over.encodeToByteArray())

    /** The same for a file that may not be text. */
    fun replace(text: String, over: ByteArray): RecordResult = save(text, over)

    /** The record's own bytes, text or not. Null when there are none or they cannot be read. */
    fun bytes(): ByteArray? = runCatching { disk.read(record) }.getOrNull()

    /**
     * Null when it cannot be read or made. A damaged id is replaced.
     * A confirmed save of the record confirms the id too: they share a folder.
     */
    fun deviceId(): String? = synchronized(saving) {
        try {
            storedId() ?: run {
                makeFolder()
                disk.lock(lockFile()).use {
                    storedId() ?: run {
                        put(device, "android-${UUID.randomUUID()}")
                        storedId()
                    }
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun storedId(): String? = disk.read(device)?.decodeToString()?.takeIf(deviceIdShape::matches)

    /** The units each test is shown in on this phone, as JSON. They are no part of the record. */
    fun unitChoices(): String? = (read(choices) as? Record)?.text

    fun keepUnitChoices(json: String): Boolean = keep(choices, json)

    private val reminders = File(folder, "reminders")

    internal fun reminders() = (read(reminders) as? Record)?.text

    internal fun keepReminders(text: String): Boolean = synchronized(saving) {
        runCatching { disk.lock(lockFile()).use { put(reminders, text) } == Saved }.getOrDefault(false)
    }

    internal fun clearReminders(): Boolean = synchronized(saving) {
        runCatching {
            disk.lock(lockFile()).use {
                val parts = listOf(reminders, temporary(reminders)).filter { read(it) != Absent }
                if (parts.isEmpty()) return true
                parts.forEach(disk::remove)
            }
            synced() || synced()
        }.getOrDefault(false)
    }

    /** A mark beside the record says its first questions are not all answered. One that cannot be read counts as there. */
    fun firstRunUnderWay(): Boolean = read(firstRun) != Absent

    fun beginFirstRun(): Boolean = keep(firstRun, "")

    /** True once the folder is synced without the mark, which confirms every save before it too. */
    fun endFirstRun(): Boolean = synchronized(saving) {
        runCatching {
            disk.lock(lockFile()).use { if (firstRunUnderWay()) disk.remove(firstRun) }
            synced() || synced()
        }.getOrDefault(false)
    }

    private fun keep(file: File, text: String): Boolean = synchronized(saving) {
        runCatching { disk.lock(lockFile()).use { put(file, text) } !is NotSaved }.getOrDefault(false)
    }

    /** Removes what a stopped save left behind. */
    fun cleanUp() {
        synchronized(saving) {
            runCatching {
                disk.lock(lockFile()).use { listOf(record, device, choices, firstRun, reminders).forEach { runCatching { disk.remove(temporary(it)) } } }
            }
        }
    }

    private fun read(file: File): OnDisk = try {
        onDisk(disk.read(file))
    } catch (_: Exception) {
        DidNotLoad
    }

    private fun onDisk(bytes: ByteArray?): OnDisk = try {
        bytes?.let { Record(it.decodeToString(throwOnInvalidSequence = true)) } ?: Absent
    } catch (_: CharacterCodingException) {
        Damaged
    }

    private fun save(text: String, over: ByteArray?): RecordResult = synchronized(saving) {
        try {
            if (over == null) makeFolder()
            disk.lock(lockFile()).use {
                val there = try { disk.read(record) } catch (_: Exception) { return NotSaved(DidNotLoad) }
                if (if (over == null) there == null else over.contentEquals(there)) put(record, text) else NotSaved(onDisk(there))
            }
        } catch (error: Exception) {
            NotSaved(read(record), reason(error))
        }
    }

    // Android makes its own no-backup folder without syncing it, so that folder's parent is synced too.
    private fun makeFolder() {
        disk.makeFolder(folder)
        val parent = checkNotNull(folder.parentFile)
        sync(parent)
        sync(checkNotNull(parent.parentFile))
    }

    private fun put(file: File, text: String): RecordResult {
        val temporary = temporary(file)
        try {
            write(temporary, text.encodeToByteArray(throwOnInvalidSequence = true))
            disk.rename(temporary, file)
        } catch (error: Exception) {
            runCatching { disk.remove(temporary) }
            val there = read(file)
            if ((there as? Record)?.text != text) return NotSaved(there, reason(error))
        }
        return if (synced() || synced()) Saved else WrittenNotConfirmed
    }

    private fun write(file: File, bytes: ByteArray) {
        val open = disk.create(file)
        try {
            var written = 0
            while (written < bytes.size) {
                val more = disk.write(open, bytes, written, bytes.size - written)
                check(more > 0)
                written += more
            }
            disk.sync(open)
        } finally {
            disk.close(open)
        }
    }

    private fun synced(): Boolean = runCatching { sync(folder) }.isSuccess

    private fun sync(folder: File) {
        val open = disk.openFolder(folder)
        try {
            disk.sync(open)
        } finally {
            disk.close(open)
        }
    }

    private fun reason(error: Exception) = if (disk.isFull(error)) Reason.Full else Reason.Other

    private fun lockFile() = File(folder, ".lock")

    private fun temporary(file: File) = File(folder, ".${file.name}.tmp")
}
