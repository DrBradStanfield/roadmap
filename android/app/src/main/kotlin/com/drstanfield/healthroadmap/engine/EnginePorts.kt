package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.record.RecordResult

/** What the phone lends the engine. A port left out answers as the iPhone does with none attached. */
data class EnginePorts(
    val http: HttpSender? = null,
    val cloud: CloudPort? = null,
    val phone: PhoneFiles? = null,
)

/** Follow no redirect, keep no cookie and no cache. */
fun interface HttpSender {
    suspend fun send(request: HttpRequest): HttpReply
}

class HttpRequest internal constructor(
    val method: String, val url: String, val headers: Map<String, String>, val body: ByteArray?,
    internal val ticket: InboxFence.Ticket?,
) {
    constructor(method: String, url: String, headers: Map<String, String>, body: ByteArray?) : this(method, url, headers, body, null)
}

sealed interface HttpReply {
    class Answered(val status: Int, val statusText: String, val headers: Map<String, String>, val body: ByteArray) : HttpReply

    /** `code` is an NSURLErrorDomain code on every platform (ios/engine/shim.ts). */
    data class Unreached(val code: Int) : HttpReply
}

interface CloudPort {
    suspend fun accessToken(provider: String, force: Boolean): TokenAnswer

    /** Called on the engine's thread, in order. Hand the news on and return at once. */
    fun notify(event: String, payload: String, session: Int)
}

sealed interface TokenAnswer {
    class Token(val value: String) : TokenAnswer
    data class Failed(val cause: TokenCause) : TokenAnswer
}

enum class TokenCause(val wireName: String) { SIGN_IN("sign-in"), NO_ANSWER("no-answer"), OTHER("other") }

interface PhoneFiles {
    /** Null when there is no record. An unreadable record throws. */
    fun read(): String?

    /** Null once the record is written. */
    fun write(text: String): RecordResult.Reason?
    fun remove()
    fun pending(op: String): Int
    fun keepChat(text: String): Boolean = false
    fun pendingErase(write: String?, expected: String?): String
}
