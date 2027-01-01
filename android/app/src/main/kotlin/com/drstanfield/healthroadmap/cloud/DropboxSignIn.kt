package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.cloud.DropboxWeb.Granted
import com.drstanfield.healthroadmap.cloud.SignInEvent.Began
import com.drstanfield.healthroadmap.cloud.SignInEvent.Claimed
import com.drstanfield.healthroadmap.cloud.SignInEvent.Ended
import com.drstanfield.healthroadmap.cloud.SignInEvent.Left
import com.drstanfield.healthroadmap.cloud.SignInEvent.NotBegun
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.SyncFile
import java.net.URLDecoder
import java.security.MessageDigest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Who signed in. Never a data class: its text would print the account. */
class SignedIn internal constructor(val account: String, internal val keepTokens: () -> Boolean)

enum class SignInFailure { DECLINED, NO_ANSWER, REFUSED, NO_ACCOUNT, NOT_KEPT, UNAVAILABLE, OTHER }

/** Where the one sign-in is. A process that ended starts at None, and the attempt on file can still come back. */
sealed interface SignInState {
    data object None : SignInState

    /** The browser is open. */
    data object Away : SignInState

    data class Exchanging(val attempt: Int) : SignInState

    class Consent internal constructor(
        val sender: () -> android.content.IntentSender,
        internal val key: Long,
        internal val attempt: DriveAttempt = DriveAttempt.First,
    ) : SignInState {
        internal val resultKey = java.util.UUID.randomUUID().toString()
    }

    data class Launched(val consent: Consent) : SignInState

    class Done(val signedIn: SignedIn, val key: Long = 0) : SignInState

    data class Failed(val why: SignInFailure) : SignInState
}

internal sealed interface SignInEvent {
    data object Began : SignInEvent

    /** The phone could not keep the attempt. */
    data object NotBegun : SignInEvent

    /** The browser came back with the attempt's own state, and the attempt has left the disk. */
    data class Claimed(val attempt: Int) : SignInEvent

    data object Dismiss : SignInEvent
    data object Hidden : SignInEvent
    class LaunchFailed(val consent: SignInState.Consent) : SignInEvent
    class Launch(val consent: SignInState.Consent) : SignInEvent

    class Ended(val attempt: Int, val result: SignInState) : SignInEvent

    /** The person gave up, or a page took the answer. */
    data object Left : SignInEvent
}

/** An answer lands only on the exchange that asked for it. */
internal fun transition(state: SignInState, event: SignInEvent): SignInState = when (event) {
    Began -> SignInState.Away
    NotBegun -> SignInState.Failed(SignInFailure.NOT_KEPT)
    is Claimed -> SignInState.Exchanging(event.attempt)
    SignInEvent.Dismiss, SignInEvent.Hidden -> when (state) {
        is SignInState.Exchanging, is SignInState.Consent -> SignInState.None
        is SignInState.Launched -> if (event == SignInEvent.Dismiss) SignInState.None else state
        else -> state
    }
    is SignInEvent.LaunchFailed -> if (state == SignInState.Launched(event.consent)) SignInState.Failed(SignInFailure.OTHER) else state
    is SignInEvent.Launch -> if (state === event.consent) SignInState.Launched(event.consent) else state
    is Ended -> if (state == SignInState.Exchanging(event.attempt)) event.result else state
    Left -> SignInState.None
}

/** Signs in to Dropbox in a browser tab. One for the app: a new attempt replaces the last. */
internal class DropboxSignIn(
    private val sealed: SealedFiles,
    override val files: CloudFiles,
    private val tokens: DropboxTokens,
    private val http: HttpSender,
    private val now: () -> Long = System::currentTimeMillis,
) : CloudGrant {
    override val provider = DropboxWeb.ID
    override suspend fun accessToken(force: Boolean) = tokens.accessToken(force)
    override fun endGrant() = synchronized(tokens) { sealed.drop(SyncFile.TOKENS) }

    private val shown = MutableStateFlow<SignInState>(SignInState.None)
    override val state: StateFlow<SignInState> = shown.asStateFlow()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // Touched only while holding this.
    private var attempts = 0

    /** Never a data class: its text would print the secrets. */
    @Serializable
    private class Attempt(val pkce: Pkce, val startedAt: Long, val key: Long)

    /** The address to open, or null when the attempt could not be kept. */
    override suspend fun begin(key: Long): String? = locked {
        val pkce = Pkce.random()
        if (sealed.keep(SyncFile.ATTEMPT, Json.encodeToString(Attempt(pkce, now(), key)))) {
            send(Began)
            DropboxWeb.signInAddress(pkce)
        } else {
            send(NotBegun)
            null
        }
    }

    override suspend fun notKept() = locked { send(NotBegun) }

    override suspend fun leave(): Boolean = locked {
        sealed.drop(SyncFile.ATTEMPT).also { send(Left) }
    }

    /** True when `address` ends the attempt on file. Any other changes nothing, whoever sent it. */
    suspend fun returned(address: String): Boolean = locked {
        val answer = answerIn(address) ?: return@locked false
        val saved = sealed.read(SyncFile.ATTEMPT) as? Opened.Text ?: return@locked false
        val attempt = runCatching { Json.decodeFromString<Attempt>(saved.value) }.getOrNull() ?: return@locked false
        if (now() - attempt.startedAt !in 0..LASTS_MILLIS) return@locked false
        if (!MessageDigest.isEqual(answer["state"].orEmpty().encodeToByteArray(), attempt.pkce.state.encodeToByteArray())) return@locked false
        val id = ++attempts
        send(Claimed(id))
        val code = answer["code"].orEmpty()
        when {
            // One that stays on the disk could be used twice.
            !sealed.drop(SyncFile.ATTEMPT) -> end(id, SignInFailure.NOT_KEPT)
            answer["error"] == "access_denied" -> end(id, SignInFailure.DECLINED)
            code.isEmpty() -> end(id, SignInFailure.REFUSED)
            else -> scope.launch {
                val result = exchange(code, attempt)
                locked { send(Ended(id, result)) }
            }
        }
        true
    }

    private fun end(id: Int, why: SignInFailure) = send(Ended(id, SignInState.Failed(why)))

    private suspend fun exchange(code: String, attempt: Attempt): SignInState = when (val granted = DropboxWeb.exchange(http, code, attempt.pkce.verifier)) {
        is Granted.Tokens -> granted.reply.run {
            when {
                refresh == null -> SignInState.Failed(SignInFailure.REFUSED)
                account == null -> SignInState.Failed(SignInFailure.NO_ACCOUNT)
                else -> {
                    val saved = SavedTokens(access, refresh, tokens.expiry(this))
                    SignInState.Done(SignedIn(account) { tokens.keep(saved) }, attempt.key)
                }
            }
        }
        Granted.NoAnswer -> SignInState.Failed(SignInFailure.NO_ANSWER)
        Granted.Refused, Granted.Other -> SignInState.Failed(SignInFailure.REFUSED)
    }

    private fun send(event: SignInEvent) {
        shown.value = transition(shown.value, event)
    }

    private suspend fun <T> locked(work: () -> T): T = withContext(Dispatchers.IO) { synchronized(this@DropboxSignIn, work) }

    internal companion object {
        const val LASTS_MILLIS = 60 * 60 * 1000L

        /** The answer's fields, or null for an address that is not the redirect's own or names a field twice. */
        fun answerIn(address: String): Map<String, String>? {
            if (!address.startsWith("${DropboxWeb.REDIRECT}?")) return null
            val fields = address.substringAfter('?').substringBefore('#').split("&")
                .map { runCatching { URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8") }.getOrElse { return null } }
            return fields.toMap().takeIf { it.size == fields.size }
        }
    }
}
