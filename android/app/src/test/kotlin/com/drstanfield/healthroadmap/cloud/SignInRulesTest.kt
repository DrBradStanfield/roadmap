package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.cloud.SignInEvent.Began
import com.drstanfield.healthroadmap.cloud.SignInEvent.Claimed
import com.drstanfield.healthroadmap.cloud.SignInEvent.Ended
import com.drstanfield.healthroadmap.cloud.SignInEvent.Left
import com.drstanfield.healthroadmap.cloud.SignInEvent.NotBegun
import com.drstanfield.healthroadmap.cloud.SignInState.Away
import com.drstanfield.healthroadmap.cloud.SignInState.Exchanging
import com.drstanfield.healthroadmap.cloud.SignInState.Failed
import com.drstanfield.healthroadmap.cloud.SignInState.None
import java.io.EOFException
import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.cert.CertificateException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC2 and AC6. The rules of a sign-in that need no phone. */
class SignInRulesTest {
    private val declined = Failed(SignInFailure.DECLINED)

    @Test
    fun everyStepFromEveryState() {
        val consent = SignInState.Consent({ error("unused") }, 1)
        val retry = SignInState.Consent(consent.sender, 1, DriveAttempt.Retry)
        val done = SignInState.Done(SignedIn("account") { true })
        val states = listOf(None, Away, Exchanging(1), declined, consent, retry, done)
        val steps = mapOf(
            Began to List(states.size) { Away },
            NotBegun to List(states.size) { Failed(SignInFailure.NOT_KEPT) },
            Claimed(2) to List(states.size) { Exchanging(2) },
            Left to List(states.size) { None },
            Ended(1, declined) to listOf(None, Away, declined, declined, consent, retry, done),
            Ended(1, consent) to listOf(None, Away, consent, declined, consent, retry, done),
            Ended(1, retry) to listOf(None, Away, retry, declined, consent, retry, done),
            Ended(2, None) to states,
        )
        for ((event, next) in steps) assertEquals("$event", next, states.map { transition(it, event) })
    }

    @Test
    fun onlyTheRedirectsOwnAddressIsRead() {
        val own = DropboxWeb.REDIRECT
        assertEquals("db-xf96vqvjotm5xhx://2/token", own)
        assertEquals(mapOf("code" to "a b/c", "state" to "s"), DropboxSignIn.answerIn("$own?code=a+b%2Fc&state=s#x"))
        listOf(
            "", own, "https://2/token?code=c&state=s", "db-other://2/token?code=c&state=s", "db-xf96vqvjotm5xhx://3/token?code=c&state=s",
            "db-xf96vqvjotm5xhx://2/tokens?code=c&state=s", "db-xf96vqvjotm5xhx://2/token/?code=c&state=s", "db-xf96vqvjotm5xhx://x@2/token?code=c&state=s",
            "$own?state=s&code=c&state=t", "$own?code=%zz&state=s",
        ).forEach { assertNull(it, DropboxSignIn.answerIn(it)) }
    }

    @Test
    fun theAddressAsksAsTheIPhoneDoes() {
        // RFC 7636's own example.
        val pkce = Pkce("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "made-up-state")
        assertEquals(
            "https://www.dropbox.com/oauth2/authorize?client_id=xf96vqvjotm5xhx&response_type=code&redirect_uri=db-xf96vqvjotm5xhx%3A%2F%2F2%2Ftoken" +
                "&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=made-up-state&token_access_type=offline",
            DropboxWeb.signInAddress(pkce),
        )
        val (first, second) = List(2) { Pkce.random() }
        assertEquals(listOf(43, 22), listOf(first.verifier.length, first.state.length))
        assertNotEquals(first.verifier, second.verifier)
        assertNotEquals(first.state, second.state)
    }

    @Test
    fun aTokenReplyReadsAsHealthCoresTableSays() {
        val table = Json.parseToJsonElement(checkNotNull(javaClass.classLoader?.getResource("token-reply-cases.json")).readText()).jsonObject
        val cases = table.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 30)
        for (case in cases) {
            val body = case.getValue("body").jsonPrimitive.content
            val connect = case.getValue("connect").jsonPrimitive.boolean
            // A sign-in that cannot last is no sign-in, so a connect also needs a refresh token.
            val read = TokenReply.read(body)?.takeIf { !connect || it.refresh != null }
            val want = case.getValue("reply").takeIf { it != JsonNull }?.jsonObject
            val at = "$connect $body"
            assertEquals(at, want?.get("access_token")?.jsonPrimitive?.content, read?.access)
            assertEquals(at, want?.get("refresh_token")?.jsonPrimitive?.content, read?.refresh)
            assertEquals(at, want?.get("expires_in")?.jsonPrimitive?.double, read?.expiresIn)
        }
        assertEquals("dbid:made-up", TokenReply.read("""{"access_token":"test-token-good","expires_in":1,"account_id":"dbid:made-up"}""")?.account)
    }

    @Test
    fun eachFailureHasTheCodeTheEngineKnows() {
        val untrusted = SSLHandshakeException("").apply { initCause(CertificateException()) }
        val codes = mapOf(
            SocketTimeoutException() to -1001, UnknownHostException() to -1003, ConnectException() to -1004, NoRouteToHostException() to -1004,
            SSLHandshakeException("") to -1200, untrusted to -1202, SSLPeerUnverifiedException("") to -1202,
            SocketException() to -1005, EOFException() to -1005, IOException() to -1005, IllegalStateException() to 0,
        )
        for ((error, code) in codes) assertEquals("$error", code, PhoneSender.codeOf(error))
    }

    @Test
    fun nothingThatHoldsASecretPrintsIt() {
        val tokens = SavedTokens("test-token-good", "test-refresh-good", 1)
        val signedIn = SignedIn("dbid:made-up") { tokens.access.isNotEmpty() }
        val held = listOf(tokens, signedIn, SignInState.Done(signedIn), Ended(1, SignInState.Done(signedIn)), Pkce("made-up-verifier", "made-up-state"), TokenReply("test-token-good", null, 1.0, "dbid:made-up"))
        for (value in held) for (secret in listOf("test-", "dbid", "made-up")) assertFalse("$value", secret in "$value")
    }
}
