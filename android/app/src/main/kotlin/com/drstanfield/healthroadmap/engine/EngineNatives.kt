package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.record.RecordResult.Reason
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The bridge's natives. JavaScript never holds a token: it gets a sentinel, and only an allowed request swaps it. */
internal class EngineNatives(
    private val ports: EnginePorts,
    private val scope: CoroutineScope,
    private val callBack: suspend (id: Long, args: List<Any?>) -> Unit,
) {
    val inbox = (ports.cloud as? InboxCloud)?.inboxSetup?.let { InboxPort(it, scope, callBack) }
    private val waiting = mutableMapOf<Long, Job>()

    /** A JavaScript callback arrives as the id engine-host.js keeps it under, which is also the request's or timer's id. */
    fun call(name: String, args: List<Any?>): Any? = try {
        answer(name, args)
    } catch (_: Exception) {
        // What a port threw may name a file or an account, and the engine shows what it is given.
        throw IllegalStateException("The phone could not answer.")
    }

    private fun answer(name: String, args: List<Any?>): Any? = when (name) {
        "inbox" -> checkNotNull(inbox).answer(args[0] as String, args[1] as ByteArray?, args[2]?.let(::idOf))
        "http" -> later(args[4]) { request(args[0] as String, args[1] as String, args[2] as String, args[3] as ByteArray?) }
        "setTimer" -> later(args[1]) {
            delay((args[0] as Number).toLong())
            emptyList()
        }
        "cancelHttp", "clearTimer" -> waiting.remove(idOf(args[0]))?.cancel()
        "utf8Encode" -> (args[0] as String).encodeToByteArray()
        "utf8Decode" -> (args[0] as ByteArray).decodeToString()
        "accessToken" -> later(args[2]) { accessToken(args[0] as String, args[1] as Boolean) }
        "keepChat" -> if (ports.phone?.keepChat(args[0] as String) == true) "" else "failed"
        "phoneRead" -> phoneRead()
        "phoneWrite" -> phoneWrite(args[0] as String)
        "phoneRemove" -> ports.phone?.remove()
        "pending" -> ports.phone?.pending(args[0] as String) ?: 0
        "pendingErase" -> ports.phone?.pendingErase(args[0] as String?, args[1] as String?)
        "notify" -> ports.cloud?.notify(args[0] as String, args[1] as String, (args[2] as Number).toInt())
        "randomUUID" -> UUID.randomUUID().toString()
        else -> error("Unknown native: $name")
    }.takeUnless { it == Unit }

    private fun idOf(value: Any?): Long = (value as Number).toLong()

    private fun later(callback: Any?, work: suspend () -> List<Any?>): Long {
        val id = idOf(callback)
        waiting[id] = scope.launch {
            val answer = work()
            waiting.remove(id)
            callBack(id, answer)
        }
        return id
    }

    private suspend fun request(method: String, url: String, headers: String, body: ByteArray?): List<Any?> {
        fun refused() = failed("This app does not send that request.", json("kind" to "refused"))
        val inbox = (ports.cloud as? InboxCloud)?.inbox
        val allowed = EngineHttp.check(method, url, Json.decodeFromString<Map<String, String>>(headers), body, inbox)
        val sender = ports.http
        if (allowed == null || sender == null) return refused()
        val token = when (val answer = token(allowed.provider, force = false)) {
            is TokenAnswer.Token -> answer.value
            is TokenAnswer.Failed -> return failed("Not signed in.", json("kind" to "no-token", "cause" to answer.cause.wireName))
        }
        currentCoroutineContext().ensureActive()
        if (allowed.ticket?.live() == false) return refused()
        val sent = HttpRequest(method, url, allowed.headers + ("Authorization" to "Bearer $token"), allowed.body, allowed.ticket)
        return when (val reply = sender.answer(sent)) {
            is HttpReply.Answered -> {
                currentCoroutineContext().ensureActive()
                if (allowed.ticket?.live() == false) return refused()
                if (reply.status in 200..299 && (allowed.call == InboxCall.LIST || allowed.call == InboxCall.NEXT)) {
                    allowed.ticket?.keep(reply.body)
                }
                listOf(reply.status, reply.statusText, Json.encodeToString(reply.headers), reply.body, null, null)
            }
            is HttpReply.Unreached -> failed("The request got no answer.", json("kind" to "network", "code" to reply.code))
        }
    }

    private fun failed(message: String, why: String): List<Any?> = listOf(0, "", "{}", null, message, why)

    private suspend fun HttpSender.answer(request: HttpRequest): HttpReply = try {
        send(request)
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        HttpReply.Unreached(0)
    }

    private suspend fun token(provider: String, force: Boolean): TokenAnswer = try {
        ports.cloud?.accessToken(provider, force) ?: TokenAnswer.Failed(TokenCause.SIGN_IN)
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        TokenAnswer.Failed(TokenCause.OTHER)
    }

    /** No words: the engine has its own for each cause. */
    private suspend fun accessToken(provider: String, force: Boolean): List<Any?> = when (val answer = token(provider, force)) {
        is TokenAnswer.Token -> listOf(EngineHttp.SENTINEL + provider, null, false)
        is TokenAnswer.Failed -> listOf(null, null, answer.cause == TokenCause.SIGN_IN, answer.cause.wireName)
    }

    private fun phoneRead(): String = runCatching { ports.phone?.read() }.fold(
        onSuccess = { json("text" to it) },
        onFailure = { json("error" to "The record on this phone could not be read.") },
    )

    /** "" means the write landed. The engine puts its own sentence before these words. */
    private fun phoneWrite(text: String): String {
        val phone = ports.phone ?: return "Not connected."
        return when (runCatching { phone.write(text) }.getOrDefault(Reason.Other)) {
            null -> ""
            Reason.Full -> "Its storage is full."
            Reason.Other -> "Try again."
        }
    }

    private fun json(vararg fields: Pair<String, Any?>): String = JsonObject(
        fields.associate { (name, value) -> name to if (value is Number) JsonPrimitive(value) else JsonPrimitive(value as String?) },
    ).toString()
}
