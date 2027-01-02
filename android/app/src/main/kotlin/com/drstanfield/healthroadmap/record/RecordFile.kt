package com.drstanfield.healthroadmap.record

import android.content.Context
import com.drstanfield.healthroadmap.exports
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
import java.io.FileNotFoundException
import java.nio.charset.CharacterCodingException
import java.security.MessageDigest
import java.nio.file.Files
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonObject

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

/** The small files beside the record that say which cloud it syncs with, and hold its sign-in. They hold no health values. */
internal enum class SyncFile(val fileName: String) {
    PROVIDER("sync-provider"),
    ACCOUNT("sync-account"),
    HISTORY("sync-history"),
    DRIVE_HINT("sync-drive-hint"),
    COUNTED("sync-counted"),

    /** The provider's id until its first open lands. */
    FIRST_CONNECT("sync-first-connect"),

    /** There while the phone holds changes the cloud lacks. */
    PENDING("sync-pending"),

    /** Sealed. */
    TOKENS("sync-tokens"),

    /** Sealed. The one sign-in whose browser has not come back. */
    ATTEMPT("sync-attempt"),
}

private val saving = Any()
private val deviceIdShape = Regex("android-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

/** The person's record and this phone's id. Every call waits on the disk, so none belongs on the main thread. */
class RecordFile internal constructor(private val folder: File, private val disk: Disk = PhoneDisk, private val exports: File? = null, private val consent: File = folder) {
    constructor(context: Context) : this(File(context.noBackupFilesDir, "Record"), exports = context.exports, consent = context.noBackupFilesDir)

    private fun locked(work: () -> Unit) = holding {
        disk.lock(lockFile()).use { work() }
    }

    internal val inbox = InboxFile(folder, disk, File(exports?.parentFile ?: folder, "inbox"), ::locked) { file, text ->
        holding {
            makeFolder()
            locked { check(put(file, text) == Saved) }
        }
    }

    private val originals = File(folder, "originals")
    internal fun localOriginal(ref: String, folders: Set<String>): ByteArray? {
        if (!allowedOriginal(ref, folders)) return null
        val source = File(originals, ref)
        if (source.canonicalFile != File(folder.canonicalFile, "originals/$ref") || !source.isFile) return null
        return source.readBytes()
    }

    internal fun clearOriginals() = runCatching {
        val root = originals.toPath()
        if (!Files.notExists(root, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            Files.walk(root).use { paths -> paths.sorted(Comparator.reverseOrder()).forEach { Files.delete(it) } }
        }
    }.isSuccess
    internal fun clearPreviews() = exports?.parentFile?.let { File(it, "originals").deleteRecursively() } ?: true

    /** A launch deletes the copy, and the app it was shared with may not have read it yet. */
    internal fun exported() = exports?.list()?.isNotEmpty() == true

    internal fun clearExports() = exports?.deleteRecursively() != false

    private val record = File(folder, "health-roadmap.json")
    private val device = File(folder, "device-id")
    private val choices = File(folder, "unit-choices.json")
    private val tour = File(folder, "tour")
    private val restart = File(folder, "engine-restart")

    internal fun restarted(): Long = when (val mark = read(restart)) {
        Absent -> 0L
        is Record -> mark.text.toLongOrNull() ?: Long.MAX_VALUE
        else -> Long.MAX_VALUE
    }

    internal fun markRestart(version: Long) = runCatching {
        locked { check(put(restart, version.toString()) == Saved) }
    }.isSuccess

    private val firstRun = File(folder, "first-run")

    private val chat = File(folder, "chat-history.json")
    private val pending = File(folder, "chat-erase")

    internal fun chatErasePending() = read(pending) != Absent
    internal val syncPaths get() = setOf("/${record.name}", "/${chat.name}")

    internal fun chatOnDisk() = read(chat)

    internal fun clearHistory(text: String?) = if (text == null) drop(chat) else keep(chat, text)

    internal fun history(): String? {
        check(!checking())
        check(read(pending) == Absent)
        return when (val stored = chatOnDisk()) {
            Absent -> null
            is Record -> stored.text.also { check(Json.parseToJsonElement(it).jsonObject["conversations"] is JsonArray) }
            else -> error("Unreadable history")
        }
    }

    internal fun keepHistory(previous: String?, next: String, eraser: Eraser, at: Long) = synchronized(saving) {
        disk.lock(lockFile()).use {
            history() == previous && put(chat, next) { rename ->
                synchronized(eraser) {
                    check(eraser.accepts(at))
                    rename()
                }
            } == Saved
        }
    }

    // A damaged record is replaced with a first record. Its creation stamp survives ordinary edits too.
    @Serializable
    private class Stamp(val eraseEpoch: Long = 0, val erasedAt: String? = null, val createdAt: String? = null) {
        fun includes(target: Stamp): Boolean {
            if (eraseEpoch != target.eraseEpoch) return eraseEpoch > target.eraseEpoch
            return if (target.erasedAt != null) erasedAt == target.erasedAt
                else createdAt == checkNotNull(target.createdAt)
        }
    }

    @Serializable
    private class Pending(val before: String, val target: Stamp, val tombstones: String?) {
        fun applies(bytes: ByteArray) = before != fingerprint(bytes) &&
            stamp(bytes.decodeToString(throwOnInvalidSequence = true)).includes(target)
    }

    private companion object {
        val reader = Json { ignoreUnknownKeys = true }

        fun stamp(text: String): Stamp {
            val meta = reader.parseToJsonElement(text).jsonObject.getValue("meta")
            return reader.decodeFromJsonElement(Stamp.serializer(), meta)
        }

        fun fingerprint(bytes: ByteArray) = java.util.Base64.getEncoder()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes))
    }

    internal fun replaceForErase(text: String, over: ByteArray, tombstones: String?) =
        save(text, over) {
            // Keep an earlier committed retry until its tombstones reach disk.
            val retry = when (val mark = read(pending)) {
                Absent -> false
                is Record -> Json.decodeFromString<Pending>(mark.text).applies(over)
                else -> return@save false
            }
            if (retry || chatOnDisk() == Absent) return@save true
            val next = Pending(fingerprint(over), stamp(text), tombstones)
            put(pending, Json.encodeToString(Pending.serializer(), next)) == Saved
        }.let { result ->
            if ((result == Saved || result == WrittenNotConfirmed) && !clearOriginals()) WrittenNotConfirmed else result
        }

    internal fun holdsErase(text: String): Boolean = runCatching {
        stamp((read() as Record).text).includes(stamp(text))
    }.getOrDefault(false)

    internal fun eraseHistory(text: String, tombstones: String?): Boolean {
        val mark = Pending("", stamp(text), tombstones)
        return keep(pending, Json.encodeToString(Pending.serializer(), mark)) && finishChatErase(text)
    }

    internal fun finishChatErase(shown: String? = null): Boolean = synchronized(saving) {
        runCatching {
            disk.lock(lockFile()).use {
                val text = disk.read(pending)?.decodeToString(throwOnInvalidSequence = true) ?: return true
                val mark = Json.decodeFromString<Pending>(text)
                if (mark.applies(shown?.encodeToByteArray() ?: checkNotNull(disk.read(record)))) {
                    val next = mark.tombstones
                    if (next == null) {
                        if (chatOnDisk() != Absent) disk.remove(chat)
                        check(synced())
                    } else check(put(chat, next) == Saved)
                }
                disk.remove(pending)
                synced()
            }
        }.getOrDefault(false)
    }

    fun read(): OnDisk = read(record)

    /** Saves only when no record is there. */
    fun create(text: String): RecordResult = save(text, over = null)

    /** Saves only over the very text the new one was made from, so no other writer's save is lost. */
    fun replace(text: String, over: String): RecordResult = replace(text, over.encodeToByteArray())

    /** The same for a file that may not be text. */
    fun replace(text: String, over: ByteArray): RecordResult = save(text, over)

    fun remove(): Boolean = drop(record)

    internal fun read(small: SyncFile): OnDisk = read(small.file)

    /** A sign-in can come before the first record, so the folder may not be there. */
    internal fun keep(small: SyncFile, text: String): Boolean = holding { runCatching(::makeFolder).isSuccess && keep(small.file, text) }

    /** True once it is gone, or when it was never there. */
    internal fun drop(small: SyncFile): Boolean = drop(small.file)

    private val SyncFile.file get() = File(folder, fileName)

    /** No other thread touches the folder during `work`, which must wait on nothing but the disk. */
    internal fun <T> holding(work: () -> T): T = synchronized(saving, work)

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

    internal fun tourMark(): String = when (val found = read(tour)) {
        is Record -> found.text
        Absent -> ""
        else -> "done"
    }

    internal fun keepTour(mark: String) = keep(tour, mark)

    private val prompts = File(folder, "prompts")
    internal fun prompts() = (read(prompts) as? Record)?.text
    internal fun keepPrompts(text: String) = keep(prompts, text)

    private val reminders = File(folder, "reminders")

    internal fun reminders() = (read(reminders) as? Record)?.text

    internal fun keepReminders(text: String): Boolean = synchronized(saving) {
        runCatching { disk.lock(lockFile()).use { put(reminders, text) } == Saved }.getOrDefault(false)
    }

    internal fun labsAgreed() = com.drstanfield.healthroadmap.chat.ChatFiles(consent).labsAgreed()
    internal fun clearUploadConsent() = com.drstanfield.healthroadmap.chat.ChatFiles(consent).clearLabs()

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
    fun endFirstRun(): Boolean = drop(firstRun)

    internal fun clearTour(): Boolean = drop(tour)

    internal fun remember(provider: String): Boolean = holding {
        runCatching {
            disk.lock(lockFile()).use {
                if (put(SyncFile.HISTORY.file, provider) != Saved) return@runCatching false
                if (read(SyncFile.FIRST_CONNECT) == Absent) return@runCatching true
                disk.remove(SyncFile.FIRST_CONNECT.file)
                synced() || synced()
            }
        }.getOrDefault(false)
    }

    internal fun unlink(checked: CloudFiles.Checked, provider: String, account: String) = unlink(provider, account) {
        val unchanged = when (val mark = checked.pending) {
            Absent -> read(SyncFile.PENDING) == Absent
            is Record -> (read(SyncFile.PENDING) as? Record)?.text == mark.text
            else -> false
        }
        unchanged && (read() as? Record)?.text == checked.text
    }

    internal fun unlinkRecovery(provider: String, account: String) = unlink(provider, account) {
        read() == Absent && read(SyncFile.PENDING) == Absent && !checking() && !chatErasePending() &&
            (read(SyncFile.FIRST_CONNECT) as? Record)?.text == provider
    }

    private fun unlink(provider: String, account: String, safe: () -> Boolean): Boolean = holding {
        runCatching {
            disk.lock(lockFile()).use {
                if (!safe() ||
                    (read(SyncFile.PROVIDER) as? Record)?.text != provider || (read(SyncFile.ACCOUNT) as? Record)?.text != account
                ) return@runCatching false
                inbox.unlink(SyncFile.PROVIDER.file)
                if (!synced()) synced()
                true
            }
        }.getOrElse { read(SyncFile.PROVIDER) == Absent }
    }

    private fun drop(file: File): Boolean = synchronized(saving) {
        runCatching {
            val lock = try {
                disk.lock(lockFile())
            } catch (_: FileNotFoundException) {
                return@runCatching Files.notExists(folder.toPath())
            }
            lock.use { if (read(file) != Absent) disk.remove(file) }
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
                disk.lock(lockFile()).use {
                    val files = listOf(record, device, choices, firstRun, reminders, chat, pending, tour, prompts, restart) + SyncFile.entries.map { it.file }
                    files.forEach { runCatching { disk.remove(temporary(it)) } }
                    for (name in listOf("sync-pin", "sync-pin-google-drive")) {
                        val old = File(folder, name)
                        runCatching { disk.remove(old) }
                        runCatching { disk.remove(temporary(old)) }
                    }
                }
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

    internal fun replace(text: String, over: String, commit: (() -> Unit) -> Unit) =
        save(text, over.encodeToByteArray(), commit)

    private fun save(text: String, over: ByteArray?, commit: (() -> Unit) -> Unit = { it() }, prepare: () -> Boolean = { true }): RecordResult = synchronized(saving) {
        try {
            if (over == null) makeFolder()
            disk.lock(lockFile()).use {
                val there = try { disk.read(record) } catch (_: Exception) { return NotSaved(DidNotLoad) }
                if ((if (over == null) there == null else over.contentEquals(there)) && prepare()) put(record, text, commit) else NotSaved(onDisk(there))
            }
        } catch (error: Exception) {
            NotSaved(read(record), reason(error))
        }
    }

    // Android makes its own no-backup folder without syncing it, so that folder's parent is synced too.
    private fun makeFolder() {
        disk.makeFolder(folder)
        val parent = checkNotNull(folder.parentFile)
        disk.syncFolder(parent)
        disk.syncFolder(checkNotNull(parent.parentFile))
    }

    private fun put(file: File, text: String, commit: (() -> Unit) -> Unit = { it() }): RecordResult {
        val temporary = temporary(file)
        try {
            write(temporary, text.encodeToByteArray(throwOnInvalidSequence = true))
            commit { disk.rename(temporary, file) }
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

    private fun synced(): Boolean = runCatching { disk.syncFolder(folder) }.isSuccess

    private fun reason(error: Exception) = if (disk.isFull(error)) Reason.Full else Reason.Other

    private fun lockFile() = File(folder, ".lock")

    private fun temporary(file: File) = File(folder, ".${file.name}.tmp")
}
