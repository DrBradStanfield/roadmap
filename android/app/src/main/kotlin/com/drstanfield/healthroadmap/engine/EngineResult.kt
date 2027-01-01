package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.ReminderRefusal
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

sealed interface EngineResult<out T> {
    data class Answer<T>(val value: T) : EngineResult<T>

    data class Failure(val failure: EngineFailure, val reminderEpoch: Long? = null) : EngineResult<Nothing>

    /** An optional door this engine does not have. */
    data class Missing(val door: String) : EngineResult<Nothing>

    /** The engine threw, closed or gave an unreadable answer. Never show or log the reason: it can quote a health value. */
    data class Broken(val reason: String) : EngineResult<Nothing>
}

fun <T> EngineResult<T>.valueOrNull(): T? = (this as? EngineResult.Answer)?.value

fun <T, R> EngineResult<T>.map(change: (T) -> R): EngineResult<R> = when (this) {
    is EngineResult.Answer -> EngineResult.Answer(change(value))
    is EngineResult.Failure -> this
    is EngineResult.Missing -> this
    is EngineResult.Broken -> this
}

sealed interface DoorAnswer {
    data class Text(val text: String, val order: Long) : DoorAnswer
    class Bytes(val bytes: ByteArray) : DoorAnswer
}

private val reader = Json { ignoreUnknownKeys = true }

internal fun failure(json: String): EngineResult<Nothing> = runCatching {
    val failure = reader.decodeFromString<EngineFailure>(json)
    val header = reader.decodeFromString<ReminderRefusal>(json).reminderHeader
    EngineResult.Failure(failure, header?.eraseEpoch)
}.getOrElse { EngineResult.Broken("an unreadable failure") }

/** What settledJson holds: the work's own envelope, whose fields beside `value` some answers need, so it is kept whole. */
internal fun settled(result: EngineResult<DoorAnswer>): EngineResult<DoorAnswer> {
    val text = ((result as? EngineResult.Answer)?.value as? DoorAnswer.Text)?.text ?: return result
    val ok = runCatching { reader.decodeFromString<Settled>(text).ok }.getOrDefault(false)
    return if (ok) result else failure(text)
}

@Serializable
private class Settled(val ok: Boolean)

fun <T> EngineResult<DoorAnswer>.read(type: DeserializationStrategy<T>): EngineResult<T> = when (this) {
    is EngineResult.Answer -> runCatching { reader.decodeFromString(type, (value as DoorAnswer.Text).text) }
        .fold(onSuccess = { EngineResult.Answer(it) }, onFailure = { EngineResult.Broken("an unreadable answer: ${it.message}") })
    is EngineResult.Failure -> this
    is EngineResult.Missing -> this
    is EngineResult.Broken -> this
}
