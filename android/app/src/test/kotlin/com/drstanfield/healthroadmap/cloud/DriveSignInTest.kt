package com.drstanfield.healthroadmap.cloud

import android.content.Intent
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.record.CloudFiles
import com.drstanfield.healthroadmap.record.FakeDisk
import com.drstanfield.healthroadmap.record.Kept
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.api.CommonStatusCodes
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC21 */
class DriveSignInTest {
    private val disk = FakeDisk()
    private val file = RecordFile(File("/data/no_backup/Record"), disk)
    private val files = CloudFiles(file)
    private val consent = Authorization.Consent { error("unused") }
    private val granted = Authorization.Token("short", listOf(BuildConfig.GOOGLE_DRIVE_SCOPE))
    private var reply: suspend () -> Authorization = { granted }
    private val calls = mutableListOf<Pair<String?, String?>>()
    private val prompts = mutableListOf<AuthorizationUse>()
    private val google = object : GoogleAuthorization {
        override suspend fun authorize(hint: String?, rejected: String?, use: AuthorizationUse): Authorization {
            prompts += use
            calls += hint to rejected
            return reply()
        }
        override fun returned(data: Intent) = granted
    }

    private var user = """{"permissionId":"first","emailAddress":"hint"}"""
    private var requests = 0
    private val http = HttpSender {
        requests++
        assertEquals("GET", it.method)
        assertEquals("https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)", it.url)
        assertEquals("Bearer short", it.headers["Authorization"])
        assertNull(it.body)
        HttpReply.Answered(200, "", emptyMap(), """{"user":$user}""".encodeToByteArray())
    }
    private fun launch() = DriveSignIn(file, files, http, google)
    private val drive = launch()

    @Test fun failedStartsEndWithoutKeepingAnything() = runBlocking {
        for (why in listOf(SignInFailure.UNAVAILABLE, SignInFailure.NO_ANSWER, SignInFailure.DECLINED)) {
            reply = { Authorization.Failed(why) }
            drive.begin()
            assertEquals(SignInState.Failed(why), drive.state.value)
        }
        reply = { Authorization.Token("short", emptyList()) }
        drive.begin()
        assertEquals(SignInState.Failed(SignInFailure.REFUSED), drive.state.value)
        assertEquals(0, requests)
        reply = { granted }
        for (bad in listOf("{}", """{"permissionId":" "}""", """{"permissionId":1}""")) {
            user = bad
            drive.begin()
            assertEquals(SignInState.Failed(SignInFailure.NO_ACCOUNT), drive.state.value)
        }
        assertTrue(disk.files.isEmpty())
    }

    @Test fun aRefusedAboutTokenIsReplacedOnlyOnce() = runBlocking {
        val refused = DriveSignIn(file, files, HttpSender { HttpReply.Answered(401, "", emptyMap(), byteArrayOf()) }, google)
        refused.begin()
        assertEquals(SignInState.Failed(SignInFailure.REFUSED), refused.state.value)
        assertEquals(listOf(null to null, null to "short"), calls)
        assertEquals(List(2) { AuthorizationUse.SignIn }, prompts)
        assertEquals(Link.None, files.link())
    }

    /** US-83 AC21 */
    @Test fun closingTheSheetEndsOnlyAnUnfinishedRequest() {
        val pending = SignInState.Consent(consent.sender, 1)
        val launched = SignInState.Launched(pending)
        val done = SignInState.Done(SignedIn("account") { true })
        val none = SignInState.None
        val states = listOf(none, SignInState.Exchanging(1), pending, launched, done)
        assertEquals(listOf(none, none, none, none, done), states.map { transition(it, SignInEvent.Dismiss) })
        assertEquals(listOf(none, none, none, launched, done), states.map { transition(it, SignInEvent.Hidden) })
        val failed = SignInState.Failed(SignInFailure.OTHER)
        assertEquals(listOf(none, states[1], pending, failed, done), states.map { transition(it, SignInEvent.LaunchFailed(pending)) })
    }

    @Test fun launchTable() {
        val pending = SignInState.Consent(consent.sender, 1)
        val launched = SignInState.Launched(pending)
        val other = SignInState.Consent(consent.sender, 1)
        for ((before, after) in listOf(pending to launched, launched to launched, other to other, SignInState.None to SignInState.None)) {
            assertEquals(after, transition(before, SignInEvent.Launch(pending)))
        }
    }

    @Test fun consentOnTheOneRetryKeepsTheAttempt() = runBlocking {
        connect()
        for (status in listOf(200, 401)) {
            calls.clear()
            reply = { if (calls.size == 1) granted else consent }
            var checks = 0
            val fresh = DriveSignIn(file, files, HttpSender {
                val code = if (++checks == 1) 401 else status
                HttpReply.Answered(code, "", emptyMap(), """{"user":$user}""".encodeToByteArray())
            }, google)
            fresh.begin(7)
            val pending = fresh.state.value as SignInState.Consent
            assertSame(consent.sender, pending.sender)
            assertEquals(7L, pending.key)
            fresh.returned(pending, Intent())
            if (status == 200) {
                val done = fresh.state.value as SignInState.Done
                assertEquals(7L, done.key)
                assertEquals("first", done.signedIn.account)
            } else {
                assertEquals(SignInState.Failed(SignInFailure.REFUSED), fresh.state.value)
            }
            assertEquals(2, checks)
            assertEquals(listOf("hint" to null, "hint" to "short"), calls)
        }
    }

    @Test fun silentConsentOnTheOneRetryNeedsSignIn() = runBlocking {
        connect()
        calls.clear()
        reply = { if (calls.size == 1) granted else consent }
        val fresh = DriveSignIn(file, files, HttpSender { HttpReply.Answered(401, "", emptyMap(), byteArrayOf()) }, google)
        assertEquals(TokenAnswer.Failed(TokenCause.SIGN_IN), fresh.accessToken(false))
        assertEquals(List(2) { AuthorizationUse.Renew }, prompts.takeLast(2))
        assertEquals(SignInState.None, fresh.state.value)
        assertEquals(listOf("hint" to null, "hint" to "short"), calls)
    }

    @Test fun consentIsOnlyForTheLiveAttempt() = runBlocking {
        reply = { consent }
        drive.begin()
        val old = drive.state.value as SignInState.Consent
        val restarted = launch()
        restarted.returned(old, null)
        assertEquals(SignInState.None, restarted.state.value)
        drive.begin()
        val current = drive.state.value as SignInState.Consent
        drive.returned(old, null)
        assertEquals(current, drive.state.value)
        assertTrue(drive.launch(current))
        assertTrue(!drive.launch(current))
        drive.returned(current, null)
        assertEquals(SignInState.Failed(SignInFailure.DECLINED), drive.state.value)
        assertEquals(Link.None, files.link())
    }

    private suspend fun connect() {
        drive.begin(7)
        val done = drive.state.value as SignInState.Done
        assertEquals(7L, done.key)
        assertEquals("first", done.signedIn.account)
        assertNull(drive.hint)
        assertEquals(Kept.YES, drive.keep(done.signedIn, true))
        drive.leave()
        assertEquals("hint", drive.hint)
        assertTrue(disk.files.values.none { "short" in it.decodeToString() })
    }

    @Test fun missingAndRejectedTokensUseTheHintAndCheckTheAccountAgain() = runBlocking {
        connect()
        assertTrue(drive.accessToken(false) is TokenAnswer.Token)
        assertEquals(1, calls.size)
        val fresh = launch()
        assertTrue(fresh.accessToken(false) is TokenAnswer.Token)
        assertEquals("hint" to null, calls.last())
        user = """{"permissionId":"other","emailAddress":"hint"}"""
        val again = TokenAnswer.Failed(TokenCause.SIGN_IN)
        assertEquals(again, fresh.accessToken(true))
        assertEquals("hint" to "short", calls.last())
        fresh.begin()
        val other = (fresh.state.value as SignInState.Done).signedIn
        assertEquals(Kept.OTHER_ACCOUNT, fresh.keep(other, false))
        reply = { consent }
        assertEquals(again, fresh.accessToken(false))
        assertTrue(fresh.state.value !is SignInState.Consent)
        reply = { Authorization.Failed(SignInFailure.NO_ANSWER) }
        assertEquals(TokenAnswer.Failed(TokenCause.NO_ANSWER), fresh.accessToken(false))
        assertTrue(fresh.endGrant())
        assertNull(fresh.hint)
    }

    @Test fun theNextAccountStartsWithoutTheOldHint() = runBlocking {
        connect()
        assertEquals(RecordResult.Saved, file.create("{}"))
        assertTrue(files.disconnect(checkNotNull(files.copyDown { true })))
        assertTrue(drive.endGrant())
        user = """{"permissionId":"second","emailAddress":"next"}"""
        drive.begin()
        assertEquals(null to null, calls.last())
        val done = drive.state.value as SignInState.Done
        assertEquals(Kept.YES, drive.keep(done.signedIn, true))
        assertEquals("next", drive.hint)
    }

    @Test fun aLateAccountCheckCannotReplaceANewerAttempt() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val delayed = DriveSignIn(file, files, HttpSender {
            entered.complete(Unit)
            release.await()
            http.send(it)
        }, google)
        val first = async { delayed.begin() }
        entered.await()
        reply = { consent }
        delayed.begin()
        val current = delayed.state.value as SignInState.Consent
        release.complete(Unit)
        first.await()
        assertEquals(current, delayed.state.value)
        assertEquals(Link.None, files.link())
    }

    @Test fun accountFailureTable() = runBlocking {
        connect()
        val limits = listOf("rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded")
        for ((status, reason, cause) in listOf(
            Triple(408, "", TokenCause.NO_ANSWER),
            Triple(429, "", TokenCause.NO_ANSWER),
            Triple(503, "", TokenCause.NO_ANSWER),
            Triple(403, "dailyLimitExceededUnreg", TokenCause.SIGN_IN),
            Triple(403, "insufficientPermissions", TokenCause.SIGN_IN),
            Triple(200, "", TokenCause.OTHER),
        ) + limits.map { Triple(403, it, TokenCause.NO_ANSWER) }) {
            val body = """{"error":{"errors":[null,{"reason":"other"},{"reason":"$reason"}]}}"""
            val sender = HttpSender { HttpReply.Answered(status, "", emptyMap(), body.encodeToByteArray()) }
            val fresh = DriveSignIn(file, files, sender, google)
            assertEquals("$status $reason", TokenAnswer.Failed(cause), fresh.accessToken(false))
            if (cause == TokenCause.NO_ANSWER) {
                fresh.begin()
                assertEquals(SignInState.Failed(SignInFailure.NO_ANSWER), fresh.state.value)
            }
        }
    }

    @Test fun googleFailureTable() = runBlocking {
        connect()
        assertEquals(SignInFailure.NO_ANSWER, playUnavailable(ConnectionResult.SERVICE_UPDATING))
        assertEquals(SignInFailure.UNAVAILABLE, playUnavailable(ConnectionResult.SERVICE_MISSING))
        for ((status, why, cause) in listOf(
            Triple(CommonStatusCodes.SIGN_IN_REQUIRED, SignInFailure.REFUSED, TokenCause.SIGN_IN),
            Triple(CommonStatusCodes.NETWORK_ERROR, SignInFailure.NO_ANSWER, TokenCause.NO_ANSWER),
            Triple(CommonStatusCodes.TIMEOUT, SignInFailure.NO_ANSWER, TokenCause.NO_ANSWER),
            Triple(CommonStatusCodes.CANCELED, SignInFailure.DECLINED, TokenCause.OTHER),
            Triple(CommonStatusCodes.INTERNAL_ERROR, SignInFailure.OTHER, TokenCause.OTHER),
            Triple(null, SignInFailure.OTHER, TokenCause.OTHER),
        )) {
            assertEquals(why, playFailure(status))
            reply = { Authorization.Failed(why) }
            assertEquals(TokenAnswer.Failed(cause), launch().accessToken(false))
        }
    }

    @Test fun silentClearsARejectedCachedTokenExactlyOnce() = runBlocking {
        connect()
        for (status in listOf(200, 401)) {
            calls.clear()
            val sender = HttpSender {
                val code = if (calls.size == 1) 401 else status
                HttpReply.Answered(code, "", emptyMap(), """{"user":$user}""".encodeToByteArray())
            }
            val result = DriveSignIn(file, files, sender, google).accessToken(false)
            if (status == 200) assertTrue(result is TokenAnswer.Token)
            else assertEquals(TokenAnswer.Failed(TokenCause.SIGN_IN), result)
            assertEquals(listOf("hint" to null, "hint" to "short"), calls)
        }
    }

    @Test fun signingInAgainWithoutAnAddressKeepsTheSameAccountsHint() = runBlocking {
        connect()
        user = """{"permissionId":"first"}"""
        drive.begin()
        val done = drive.state.value as SignInState.Done
        assertEquals(Kept.YES, drive.keep(done.signedIn, false))
        assertEquals("hint", drive.hint)
    }

    @Test fun simultaneousRefusalsShareOneAnswer() = runBlocking {
        connect()
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        reply = { entered.complete(Unit); release.await(); granted }
        val first = async { drive.accessToken(true) }
        entered.await()
        val second = async(start = CoroutineStart.UNDISPATCHED) { drive.accessToken(true) }
        release.complete(Unit)
        assertTrue(first.await() === second.await())
        assertEquals(2, calls.size)
    }

    @Test fun tokenTable() {
        val missing = DriveAccess.Missing
        val flight = DriveAccess.Asking()
        val token = TokenAnswer.Token("short")
        val ready = DriveAccess.Ready(token)
        val other = DriveAccess.Asking()
        val states = listOf(missing, ready, flight)
        for ((event, expected) in listOf(
            AccessEvent.Ask(other, false) to listOf(other, ready, flight),
            AccessEvent.Ask(other, true) to listOf(other, other, flight),
            AccessEvent.Answer(other, token) to states,
            AccessEvent.Answer(flight, token) to listOf(missing, ready, ready),
            AccessEvent.Answer(flight, TokenAnswer.Failed(TokenCause.OTHER)) to listOf(missing, ready, missing),
            AccessEvent.Keep(token) to List(3) { ready },
            AccessEvent.Clear to List(3) { missing },
        )) {
            fun key(state: DriveAccess) = (state as? DriveAccess.Ready)?.token ?: state
            assertEquals(expected.map(::key), states.map { key(transition(it, event)) })
        }
    }

    @Test fun onlyATapThatSawTheOutstandingPageCanRetryUS83AC21() {
        val idle = SignInState.None
        val pending = SignInState.Consent({ error("unused") }, 1)
        val launched = SignInState.Launched(pending)
        val states = listOf(idle, SignInState.Failed(SignInFailure.OTHER), SignInState.Exchanging(1), pending, launched)
        assertEquals(listOf(true, true, false, false, false), states.map { it.canStartDrive(idle) })
        assertEquals(listOf(true, true, false, false, true), states.map { it.canStartDrive(launched) })
    }
}
