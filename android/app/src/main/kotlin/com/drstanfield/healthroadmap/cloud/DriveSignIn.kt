package com.drstanfield.healthroadmap.cloud

import android.content.Intent
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.SyncFile
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

internal sealed interface DriveAttempt {
    data object First : DriveAttempt
    data object Retry : DriveAttempt
}

internal fun SignInState.canStartDrive(seen: SignInState) = when (this) {
    SignInState.None, is SignInState.Failed -> true
    is SignInState.Launched -> this === seen
    else -> false
}

internal sealed interface DriveAccess {
    data object Missing : DriveAccess
    class Ready(val token: TokenAnswer.Token) : DriveAccess
    class Asking(val answer: CompletableDeferred<TokenAnswer> = CompletableDeferred()) : DriveAccess
}

internal sealed interface AccessEvent {
    class Ask(val flight: DriveAccess.Asking, val force: Boolean) : AccessEvent
    class Answer(val flight: DriveAccess.Asking, val result: TokenAnswer) : AccessEvent
    class Keep(val token: TokenAnswer.Token) : AccessEvent
    data object Clear : AccessEvent
}

internal fun transition(state: DriveAccess, event: AccessEvent): DriveAccess = when (event) {
    is AccessEvent.Ask -> when (state) {
        DriveAccess.Missing -> event.flight
        is DriveAccess.Ready -> if (event.force) event.flight else state
        is DriveAccess.Asking -> state
    }
    is AccessEvent.Answer -> when {
        state !== event.flight -> state
        event.result is TokenAnswer.Token -> DriveAccess.Ready(event.result)
        else -> DriveAccess.Missing
    }
    is AccessEvent.Keep -> DriveAccess.Ready(event.token)
    AccessEvent.Clear -> DriveAccess.Missing
}

internal class DriveSignIn(
    private val file: RecordFile,
    override val files: CloudFiles,
    private val http: HttpSender,
    private val google: GoogleAuthorization,
) : CloudGrant {
    fun available() = google.available()

    override val provider = "google-drive"
    private val shown = MutableStateFlow<SignInState>(SignInState.None)
    override val state = shown.asStateFlow()
    private var attempts = 0
    private var access: DriveAccess = DriveAccess.Missing

    val hint get() = (file.read(SyncFile.DRIVE_HINT) as? RecordResult.Record)?.text

    @Synchronized
    private fun send(event: SignInEvent) {
        shown.value = transition(shown.value, event)
    }

    @Synchronized
    private fun claim(): Int = (++attempts).also { send(SignInEvent.Claimed(it)) }

    override suspend fun begin(key: Long): String? = prepare(key).invoke()

    override suspend fun prepare(key: Long): suspend () -> String? {
        val id = claim()
        val account = hint
        return {
            withContext(Dispatchers.IO) { finish(id, key, authorize(account, null, AuthorizationUse.SignIn)) }
            null
        }
    }

    @Synchronized
    fun launch(consent: SignInState.Consent): Boolean {
        if (shown.value !== consent) return false
        send(SignInEvent.Launch(consent))
        return true
    }

    fun dismiss() = send(SignInEvent.Dismiss)
    fun hidden() = send(SignInEvent.Hidden)
    fun launchFailed(consent: SignInState.Consent) = send(SignInEvent.LaunchFailed(consent))

    suspend fun returned(consent: SignInState.Consent, data: Intent?) = withContext(Dispatchers.IO) {
        val id = synchronized(this@DriveSignIn) {
            if (shown.value !== consent && shown.value != SignInState.Launched(consent)) return@withContext
            claim()
        }
        val answer = if (data == null) Authorization.Failed(SignInFailure.DECLINED) else google.returned(data)
        val result = when (consent.attempt) {
            DriveAttempt.First -> initialAccount(answer, hint, AuthorizationUse.SignIn)
            DriveAttempt.Retry -> retryAccount(answer)
        }
        finish(id, consent.key, result)
    }

    private fun finish(id: Int, key: Long, checked: Checked) {
        val result = when (checked) {
            is Checked.Consent -> SignInState.Consent(checked.answer.sender, key, checked.attempt)
            Checked.Expired -> SignInState.Failed(SignInFailure.REFUSED)
            is Checked.Failed -> SignInState.Failed(checked.why)
            is Checked.Grant -> SignInState.Done(SignedIn(checked.user.permissionId) { keepGrant(checked) }, key)
        }
        send(SignInEvent.Ended(id, result))
    }

    @Serializable private class About(val user: User)
    @Serializable private class User(val permissionId: String, val emailAddress: String? = null)

    private sealed interface Checked {
        class Consent(val answer: Authorization.Consent, val attempt: DriveAttempt) : Checked
        data object Expired : Checked
        class Failed(val why: SignInFailure) : Checked
        class Grant(val user: User, val token: TokenAnswer.Token) : Checked
    }

    private suspend fun authorize(account: String?, rejected: String?, use: AuthorizationUse) =
        initialAccount(google.authorize(account, rejected, use), account, use)

    private suspend fun initialAccount(answer: Authorization, account: String?, use: AuthorizationUse): Checked = when (answer) {
        is Authorization.Consent -> Checked.Consent(answer, DriveAttempt.First)
        is Authorization.Failed -> Checked.Failed(answer.why)
        is Authorization.Token -> when (val first = checkAccount(answer)) {
            Checked.Expired -> retryAccount(google.authorize(account, answer.value, use))
            else -> first
        }
    }

    private suspend fun retryAccount(answer: Authorization): Checked = when (answer) {
        is Authorization.Consent -> Checked.Consent(answer, DriveAttempt.Retry)
        is Authorization.Failed -> Checked.Failed(answer.why)
        is Authorization.Token -> checkAccount(answer)
    }

    private suspend fun checkAccount(token: Authorization.Token): Checked {
        if (BuildConfig.GOOGLE_DRIVE_SCOPE !in token.scopes) return Checked.Failed(SignInFailure.REFUSED)
        val url = "${BuildConfig.DRIVE_API}/about?fields=user(permissionId,emailAddress)"
        val headers = mapOf("Authorization" to "Bearer ${token.value}")
        val reply = http.send(HttpRequest("GET", url, headers, null))
        if (reply !is HttpReply.Answered) return Checked.Failed(SignInFailure.NO_ANSWER)
        if (reply.status == 401) return Checked.Expired
        if (reply.status != 200) {
            val refused = reply.status in BuildConfig.REFUSED_STATUSES && !reply.rateLimited()
            return Checked.Failed(if (refused) SignInFailure.REFUSED else SignInFailure.NO_ANSWER)
        }
        val user = runCatching { Json.decodeFromString<About>(reply.body.decodeToString(throwOnInvalidSequence = true)).user }.getOrNull()
        if (user == null || user.permissionId.isBlank()) return Checked.Failed(SignInFailure.NO_ACCOUNT)
        return Checked.Grant(user, TokenAnswer.Token(token.value))
    }

    private fun HttpReply.Answered.rateLimited(): Boolean {
        if (status != 403) return false
        val root = runCatching { Json.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject
        val error = root?.get("error") as? JsonObject
        val errors = error?.get("errors") as? JsonArray ?: return false
        return errors.any {
            val reason = (it as? JsonObject)?.get("reason") as? JsonPrimitive
            reason != null && reason.content in BuildConfig.DRIVE_LIMITS
        }
    }

    private fun keepGrant(grant: Checked.Grant): Boolean {
        val email = grant.user.emailAddress
        val kept = if (!email.isNullOrBlank()) file.keep(SyncFile.DRIVE_HINT, email)
        else when (val link = files.link()) {
            is Link.Connected -> link.provider == provider && link.account == grant.user.permissionId
            Link.None -> file.drop(SyncFile.DRIVE_HINT)
            Link.DidNotLoad -> false
        }
        if (kept) access = transition(access, AccessEvent.Keep(grant.token))
        return kept
    }

    override suspend fun notKept() = send(SignInEvent.NotBegun)

    override suspend fun leave(): Boolean {
        send(SignInEvent.Left)
        return true
    }

    @Synchronized
    override fun endGrant(): Boolean {
        send(SignInEvent.Left)
        access = transition(access, AccessEvent.Clear)
        return file.drop(SyncFile.DRIVE_HINT)
    }

    override suspend fun accessToken(force: Boolean): TokenAnswer {
        val flight = DriveAccess.Asking()
        val (rejected, next) = synchronized(this) {
            val before = access
            access = transition(before, AccessEvent.Ask(flight, force))
            (before as? DriveAccess.Ready)?.token?.value to access
        }
        return when (next) {
            is DriveAccess.Ready -> next.token
            is DriveAccess.Asking -> if (next === flight) renew(flight, rejected) else next.answer.await()
            DriveAccess.Missing -> error("Missing request")
        }
    }

    private suspend fun renew(flight: DriveAccess.Asking, rejected: String?): TokenAnswer {
        var answer: TokenAnswer = TokenAnswer.Failed(TokenCause.OTHER)
        try {
            answer = withContext(Dispatchers.IO) { silent(rejected) }
        } finally {
            synchronized(this) {
                if (access !== flight) answer = TokenAnswer.Failed(TokenCause.SIGN_IN)
                access = transition(access, AccessEvent.Answer(flight, answer))
                flight.answer.complete(answer)
            }
        }
        return answer
    }

    private suspend fun silent(rejected: String?): TokenAnswer {
        val again = TokenAnswer.Failed(TokenCause.SIGN_IN)
        val link = files.link() as? Link.Connected ?: return again
        if (link.provider != provider || !files.canUse(link)) return again
        val account = hint
        return when (val result = authorize(account, rejected, AuthorizationUse.Renew)) {
            is Checked.Consent, Checked.Expired -> again
            is Checked.Failed -> when (result.why) {
                SignInFailure.REFUSED -> again
                SignInFailure.NO_ANSWER -> TokenAnswer.Failed(TokenCause.NO_ANSWER)
                else -> TokenAnswer.Failed(TokenCause.OTHER)
            }
            is Checked.Grant -> if (result.user.permissionId == link.account) result.token else again
        }
    }
}
