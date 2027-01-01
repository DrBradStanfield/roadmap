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
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
    private val google = object : GoogleAuthorization {
        override suspend fun authorize(hint: String?, rejected: String?): Authorization {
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
        assertEquals(Link.None, files.link())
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
}
