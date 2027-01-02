package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.engine.PhoneFiles
import com.drstanfield.healthroadmap.record.RecordResult.Absent
import com.drstanfield.healthroadmap.record.RecordResult.DidNotLoad
import com.drstanfield.healthroadmap.record.RecordResult.NotSaved
import com.drstanfield.healthroadmap.record.RecordResult.OnDisk
import com.drstanfield.healthroadmap.record.RecordResult.Reason
import com.drstanfield.healthroadmap.record.RecordResult.Record
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The cloud this phone is connected to, as its files say. Never a data class: its text would print the account. */
sealed interface Link {
    data object None : Link

    /** The files may name a cloud, so nothing is a leftover. */
    data object DidNotLoad : Link

    class Connected(val provider: String, val account: String?, val firstConnect: Boolean) : Link
}

enum class Kept { YES, OTHER_ACCOUNT, NO }

internal sealed interface Copy {
    data object Idle : Copy
    data object Waiting : Copy
    class Saved(val text: String) : Copy
}

internal sealed interface CopyEvent {
    data object Begin : CopyEvent
    data object End : CopyEvent
    class Written(val result: RecordResult, val text: String) : CopyEvent
}

internal fun transition(state: Copy, event: CopyEvent): Copy = when (event) {
    CopyEvent.Begin -> Copy.Waiting
    CopyEvent.End -> Copy.Idle
    is CopyEvent.Written -> when {
        state == Copy.Idle -> state
        event.result == RecordResult.Saved -> Copy.Saved(event.text)
        else -> Copy.Waiting
    }
}

internal sealed interface CloudWrite {
    val over: OnDisk

    class Allowed(override val over: OnDisk) : CloudWrite
    class Blocked(override val over: OnDisk) : CloudWrite
}

internal sealed interface WriteEvent {
    class Read(val found: OnDisk) : WriteEvent
    data object Used : WriteEvent
    data object Marked : WriteEvent
    data object Clean : WriteEvent
    data object MarkFailed : WriteEvent
}

internal fun transition(state: CloudWrite, event: WriteEvent): CloudWrite = when (event) {
    is WriteEvent.Read -> when (state) {
        is CloudWrite.Allowed -> CloudWrite.Allowed(event.found)
        is CloudWrite.Blocked -> CloudWrite.Blocked(event.found)
    }
    WriteEvent.Used -> transition(state, WriteEvent.Read(DidNotLoad))
    WriteEvent.Marked, WriteEvent.Clean -> CloudWrite.Allowed(state.over)
    WriteEvent.MarkFailed -> CloudWrite.Blocked(state.over)
}

/**
 * The phone's files for an engine with a cloud open. Each call takes RecordFile's one lock and gives it back,
 * so a save of the store's own can land between any two. One instance for each folder: it remembers the last read.
 */
class CloudFiles(private val file: RecordFile) : PhoneFiles {
    // Touched only while holding the file.
    private var writeState: CloudWrite = CloudWrite.Allowed(DidNotLoad)
    private var doubtfulWrites = 0L
    internal fun doubtfulWrites() = file.holding { doubtfulWrites }

    private var highest = 0
    private var copy: Copy = Copy.Idle

    override fun read(): String? = file.holding {
        val found = file.read()
        writeState = transition(writeState, WriteEvent.Read(found))
        when (found) {
            is Record -> found.text
            Absent -> null
            else -> error("The record cannot be read.")
        }
    }

    /** Lands only over what the last read found, once for each read. A write the disk did not confirm has landed. */
    override fun write(text: String): Reason? = file.holding {
        val before = writeState
        val over = before.over
        writeState = transition(before, WriteEvent.Used)
        val result = when {
            before is CloudWrite.Blocked -> NotSaved(DidNotLoad)
            over is Record -> file.replace(text, over = over.text)
            over == Absent -> file.create(text)
            else -> NotSaved(DidNotLoad)
        }
        if (result == RecordResult.WrittenNotConfirmed) doubtfulWrites++
        copy = transition(copy, CopyEvent.Written(result, text))
        (result as? NotSaved)?.reason
    }

    // The engine can merge another record between checking the shelf and resolving the ID.
    private val downloads = file.syncPaths.associateWith { 1 }.toMutableMap()
    internal fun allowsDownload(path: String) = file.holding { path in downloads }

    internal suspend fun <T> downloading(ref: String, read: suspend () -> T): T {
        val path = "/$ref"
        file.holding { downloads.merge(path, 1, Int::plus) }
        return try { read() } finally { file.holding { downloads.computeIfPresent(path) { _, held -> (held - 1).takeIf { it > 0 } } } }
    }

    internal fun localOriginal(ref: String, folders: Set<String>) = file.holding {
        if (link() == Link.None) file.localOriginal(ref, folders) else null
    }

    override fun keepChat(text: String) = file.clearHistory(text)

    override fun remove() {
        file.remove()
    }

    /** `clear-if:n` clears only generation n, so no change marked since is forgotten. */
    override fun pending(op: String): Int = file.holding {
        val found = marker()
        when (op) {
            "set" -> {
                highest = maxOf(highest, found.generation) + 1
                // The engine marks a change and then writes it. Unmarked it would never be sent, so that write is refused.
                found.copy(generation = highest).also {
                    writeState = transition(writeState, if (keep(it)) WriteEvent.Marked else WriteEvent.MarkFailed)
                }
            }
            "get" -> if (found == Marker()) clean() else found
            "clear-if:${found.generation}" -> if (found == Marker() || file.drop(SyncFile.PENDING)) clean() else found
            else -> found
        }.generation
    }

    private fun clean(): Marker {
        writeState = transition(writeState, WriteEvent.Clean)
        return Marker()
    }

    /** Only the account that owes the erase reads or changes it. */
    override fun pendingErase(write: String?, expected: String?): String = file.holding {
        val link = link() as? Link.Connected
        val found = marker()
        val owed = found.erase
        when {
            link?.account == null || found.generation == 0 -> ""
            owed != null && !owed.belongsTo(link) -> ""
            write == null || expected != owed?.state.orEmpty() -> owed?.state.orEmpty()
            else -> write.also { keep(found.copy(erase = if (it.isEmpty()) null else OwedErase(link.provider, link.account, it))) }
        }
    }

    internal fun canUse(link: Link.Connected): Boolean = file.holding {
        link.account != null && marker().erase?.belongsTo(link) != false
    }

    fun link(): Link = file.holding {
        when (val provider = file.read(SyncFile.PROVIDER)) {
            is Record -> when (val first = file.read(SyncFile.FIRST_CONNECT)) {
                DidNotLoad, RecordResult.Damaged -> Link.DidNotLoad
                else -> if (provider.text.isEmpty()) Link.None else
                    Link.Connected(provider.text, text(SyncFile.ACCOUNT), firstConnect = (first as? Record)?.text == provider.text)
            }
            DidNotLoad, RecordResult.Damaged -> Link.DidNotLoad
            Absent -> Link.None
        }
    }

    /**
     * The provider's file goes last, because a launch reads it first: a stop before it leaves the phone not connected.
     * `keepTokens` may be slow, so it runs with the file free.
     */
    fun connect(provider: String, account: String, firstConnect: Boolean, keepTokens: () -> Boolean): Kept {
        val now = link()
        if (now == Link.DidNotLoad || now is Link.Connected && now.account == null) return Kept.NO
        if (now is Link.Connected && (now.provider != provider || now.account != account || !canUse(now))) return Kept.OTHER_ACCOUNT
        if (now == Link.None && (file.read(SyncFile.PENDING) != Absent || !file.inbox.finishDisconnect())) return Kept.NO
        val kept =
            file.keep(SyncFile.ACCOUNT, account) &&
                keepTokens() &&
                (!firstConnect || file.keep(SyncFile.FIRST_CONNECT, provider)) &&
                file.keep(SyncFile.PROVIDER, provider)
        return if (kept) Kept.YES else Kept.NO
    }

    fun replace(text: String, over: String?): RecordResult = file.holding {
        val before = marker()
        val next = before.copy(generation = maxOf(highest, before.generation) + 1)
        highest = next.generation
        if (!keep(next)) return@holding NotSaved(file.read())
        val result = if (over == null) file.create(text) else file.replace(text, over)
        result.also {
            if (it is NotSaved && pending("get") == next.generation) {
                if (before.generation == 0) file.drop(SyncFile.PENDING) else keep(before)
            }
        }
    }

    internal class Checked(val text: String, val pending: OnDisk)

    // A missing cloud file also answers "copied". Confirm the phone's own file when no write landed.
    private fun checked(): Checked? {
        val text = (file.read() as? Record)?.text ?: return null
        val saved = copy as? Copy.Saved
        if (saved != null && saved.text != text) return null
        if (saved == null && file.replace(text, text) != RecordResult.Saved) return null
        return Checked(text, file.read(SyncFile.PENDING))
    }

    internal suspend fun copyDown(close: suspend () -> Boolean): Checked? {
        file.holding { copy = transition(copy, CopyEvent.Begin) }
        return try {
            if (!close()) null else file.holding { checked() }
        } finally {
            file.holding { copy = transition(copy, CopyEvent.End) }
        }
    }

    internal fun disconnect(checked: Checked): Boolean = file.holding {
        val saved = link() as? Link.Connected ?: return@holding false
        val account = saved.account ?: return@holding false
        file.clearPreviews()
        if (!file.unlink(checked, saved.provider, account)) return@holding false
        runCatching { clearLeftovers() }.getOrDefault(true)
    }

    internal fun leaveRecovery(saved: Link.Connected): Boolean = file.holding {
        val account = saved.account ?: return@holding false
        if (!saved.firstConnect || !file.unlinkRecovery(saved.provider, account)) return@holding false
        runCatching { clearLeftovers() }
        true
    }

    /**
     * What a connect or a disconnect that stopped left behind. For a launch only: a sign-in under way has no provider yet.
     * Its attempt stays, because the browser can come back to an app that Android closed.
     */
    fun clearLeftovers() = file.holding {
        if (link() == Link.None) {
            if (!file.inbox.finishDisconnect()) return@holding false
            val kept = setOf(SyncFile.PROVIDER, SyncFile.ATTEMPT, SyncFile.HISTORY)
            (SyncFile.entries - kept).forEach { file.drop(it) }
        }
        true
    }

    private fun text(small: SyncFile): String? = (file.read(small) as? Record)?.text

    /** One that cannot be read still says a change waits. */
    private fun marker(): Marker = when (val found = file.read(SyncFile.PENDING)) {
        Absent -> Marker()
        is Record -> runCatching { Json.decodeFromString<Marker>(found.text) }.getOrDefault(Marker(generation = 1))
        else -> Marker(generation = 1)
    }

    private fun keep(marker: Marker): Boolean = file.keep(SyncFile.PENDING, Json.encodeToString(marker))

    @Serializable
    private data class Marker(val generation: Int = 0, val erase: OwedErase? = null)
}
