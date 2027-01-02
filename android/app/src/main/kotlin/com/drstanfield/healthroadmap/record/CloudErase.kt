package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.bridge.CloudEraseAnswer
import com.drstanfield.healthroadmap.bridge.EraseReason
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.valueOrNull
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
internal class OwedErase(val provider: String, val account: String?, val state: String) {
    fun belongsTo(link: Link.Connected) = provider == link.provider && account != null && account == link.account
}

internal sealed interface CloudErase : EraseOutcome {
    fun words(get: (String) -> String): String

    class Landed(private val key: String, private val warning: String?, private val notes: List<String> = emptyList()) : CloudErase {
        override fun words(get: (String) -> String) = (listOfNotNull(get(key), warning) + notes.map(get)).joinToString(" ")
    }

    class Stopped(private val reason: String, private val website: Boolean) : CloudErase {
        override fun words(get: (String) -> String) = reason + if (website) get("websiteDeleted") else ""
    }

    data object Unreachable : CloudErase {
        override fun words(get: (String) -> String) = get("unreachable/erase")
    }

    data object Unknown : CloudErase {
        override fun words(get: (String) -> String) = get("unknown/erase")
    }
}

internal fun CloudEraseAnswer.outcome(chat: Boolean, days: String? = "", notes: List<String> = emptyList()): CloudErase {
    if (!erased) return when {
        reason == EraseReason.UNREACHABLE -> CloudErase.Unreachable
        words != null -> CloudErase.Stopped(checkNotNull(words), cloudChatErased == true)
        else -> CloudErase.Unknown
    }
    val record = when {
        success -> "done"
        refused == true -> "refused"
        else -> "waiting"
    }
    val website = if (cloudChatErased == true) "erased" else if (cloudChatProblem == "unreadable") "unreadable" else "unreachable"
    return CloudErase.Landed("$record/$chat/$website", warning(days), notes)
}

internal fun CloudEraseAnswer.warning(days: String?) = listOfNotNull(warning, days).filter { it.isNotEmpty() }.joinToString(" ").ifEmpty { null }

internal fun CloudEraseAnswer.notes(emailsStopped: Boolean, days: String?) = listOfNotNull(
    "emailReminder".takeIf { !emailsStopped && !cancel.isNullOrEmpty() }, "healthDays".takeIf { days == null },
)

@Serializable
internal sealed interface EraseWatch {
    @Serializable data object Unseen : EraseWatch
    @Serializable data class Counted(val epoch: Long, val identity: String) : EraseWatch
    @Serializable data class ChatPending(val before: Counted, val target: Counted) : EraseWatch
    @Serializable data class Checking(val before: Counted) : EraseWatch
}

internal sealed interface EraseLook {
    data object Begin : EraseLook
    data object Refused : EraseLook
    class ChatFailed(val target: EraseWatch.Counted) : EraseLook
    class Shown(val count: EraseWatch.Counted) : EraseLook
}

internal fun transition(state: EraseWatch, event: EraseLook): EraseWatch = when (event) {
    EraseLook.Begin -> if (state is EraseWatch.Counted) EraseWatch.Checking(state) else state
    EraseLook.Refused -> if (state is EraseWatch.Checking) state.before else state
    is EraseLook.ChatFailed -> when (state) {
        is EraseWatch.Checking -> EraseWatch.ChatPending(state.before, event.target)
        is EraseWatch.ChatPending -> state.copy(target = event.target)
        else -> state
    }
    is EraseLook.Shown -> event.count
}

internal fun RecordFile.watch(): EraseWatch = when (val held = read(SyncFile.COUNTED)) {
    RecordResult.Absent -> EraseWatch.Unseen
    is RecordResult.Record -> Json.decodeFromString<EraseWatch>(held.text)
    else -> error("Unreadable count")
}

internal fun RecordFile.look(event: EraseLook): Boolean {
    val before = watch()
    val next = transition(before, event)
    return next == before || keep(SyncFile.COUNTED, Json.encodeToString<EraseWatch>(next))
}

internal fun RecordFile.checking() = runCatching { watch().let { it is EraseWatch.Checking || it is EraseWatch.ChatPending } }.getOrDefault(true)

internal fun RecordFile.counted() = when (val state = watch()) {
    is EraseWatch.ChatPending -> state.before
    is EraseWatch.Checking -> state.before
    is EraseWatch.Counted -> state
    EraseWatch.Unseen -> null
}

internal enum class ChatStep { Written, Check }

internal sealed interface Cleanup {
    data object Done : Cleanup
    data object ChatPending : Cleanup
    data object Unconfirmed : Cleanup
}

internal class FollowErase(
    private val file: RecordFile,
    private val engine: EngineClient,
    private val eraser: Eraser,
    private val clearPreferences: suspend () -> Boolean,
) {
    suspend fun shown(text: String, now: EraseWatch.Counted, step: ChatStep = ChatStep.Check): Cleanup {
        val pending = file.watch() as? EraseWatch.ChatPending
        if (pending != null && now.epoch <= pending.target.epoch) {
            if (now.epoch < pending.target.epoch) return Cleanup.Unconfirmed
            if (!clearChat(text)) return Cleanup.ChatPending
            return if (file.look(EraseLook.Shown(now))) Cleanup.Done else Cleanup.Unconfirmed
        }
        val last = file.counted()
        if (last != null && now.epoch < last.epoch) return Cleanup.Unconfirmed
        if (last != null && now.epoch > last.epoch) {
            val marked = file.look(EraseLook.Begin)
            eraser.invalidateChats()
            val preferences = clearPreferences()
            val questions = file.beginFirstRun()
            val units = file.keepUnitChoices("{}")
            val exports = file.clearExports()
            val chat = step == ChatStep.Written || clearChat(text)
            if (!exports || !marked || !preferences || !questions || !units) return Cleanup.Unconfirmed
            if (!chat) return if (file.look(EraseLook.ChatFailed(now))) Cleanup.ChatPending else Cleanup.Unconfirmed
        }
        return if (file.look(EraseLook.Shown(now))) Cleanup.Done else Cleanup.Unconfirmed
    }

    private suspend fun clearChat(text: String): Boolean {
        if (!file.finishChatErase(text)) return false
        val history = file.chatOnDisk()
        if (history == RecordResult.Absent) return true
        val cleared = (history as? RecordResult.Record)?.let {
            engine.erase(text, Instant.now(), it.text).valueOrNull()
        }
        return file.eraseHistory(text, cleared?.takeIf { it.chatErased }?.chatHistory)
    }
}
