package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.cloud.DropboxSignIn.Companion.LASTS_MILLIS
import com.drstanfield.healthroadmap.cloud.SignInState.Away
import com.drstanfield.healthroadmap.cloud.SignInState.Done
import com.drstanfield.healthroadmap.cloud.SignInState.Failed
import com.drstanfield.healthroadmap.cloud.SignInState.None
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.record.CountingDisk
import com.drstanfield.healthroadmap.record.Kept
import com.drstanfield.healthroadmap.record.Link
import com.drstanfield.healthroadmap.record.SyncFile
import java.security.MessageDigest
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC6. A Dropbox sign-in from its address to the tokens on the phone, with a made-up token endpoint. */
class DropboxSignInTest {
    private val disk = CountingDisk()
    private val stage = SignInStage("DropboxSignInTest", disk)
    private val signIn get() = stage.signIn

    @After
    fun leave() = stage.leave()

    @Test
    fun aSignInEndsWithItsTokensAndAccountOnThePhone() = runBlocking {
        val address = signIn.begin()!!
        assertEquals(Away, signIn.state.value)
        stage.reply = { assertFalse("the attempt is gone before its code is used", stage.attemptFile.exists()); said(200, GRANT) }
        assertTrue(signIn.returned(back(address, "code=made-up%2Bcode")))
        val signedIn = (stage.rests() as Done).signedIn
        val form = stage.asked.single().form()
        assertEquals(listOf("authorization_code", "made-up+code", DropboxWeb.REDIRECT, "xf96vqvjotm5xhx"), listOf("grant_type", "code", "redirect_uri", "client_id").map(form::get))
        assertEquals(setOf("grant_type", "code", "redirect_uri", "client_id", "code_verifier"), form.keys)
        val challenge = MessageDigest.getInstance("SHA-256").digest(form.getValue("code_verifier").encodeToByteArray())
        assertEquals(field(address, "code_challenge"), Base64.getUrlEncoder().withoutPadding().encodeToString(challenge))

        assertEquals("nothing is kept until the app says so", Link.None, stage.files.link())
        assertFalse(signIn.isAnotherAccount(signedIn))
        assertEquals(Kept.YES, signIn.keep(signedIn, firstConnect = true))
        stage.relaunch()
        val link = stage.files.link() as Link.Connected
        assertEquals(listOf("dropbox", ACCOUNT, true), listOf(link.provider, link.account, link.firstConnect))
        assertEquals("test-token-good", (stage.tokens.accessToken(force = false) as TokenAnswer.Token).value)
    }

    @Test
    fun anAddressThatIsNotTheAnswerToThisAttemptDoesNothing() = runBlocking {
        val right = stage.begun()
        val forged = listOf(
            "${DropboxWeb.REDIRECT}?code=theirs&state=made-up", "${DropboxWeb.REDIRECT}?code=theirs", "${DropboxWeb.REDIRECT}?error=access_denied&state=made-up",
            right.replace("db-", "db-other-"), right.replace("//2/", "//3/"), right.replace("/token", "/tokens"), "$right&code=theirs", right.dropLast(1), "",
        )
        for (address in forged) assertFalse(address, signIn.returned(address))
        assertEquals(listOf<Any>(0, Away), listOf(stage.asked.size, signIn.state.value))
        assertTrue("the person's own answer still counts", signIn.returned(right))
        assertTrue(stage.rests() is Done)
    }

    @Test
    fun aRepeatedAnswerIsUsedOnce() = runBlocking {
        val right = stage.begun()
        assertEquals(1, List(6) { async { signIn.returned(right) } }.awaitAll().count { it })
        val done = stage.rests()
        assertFalse(signIn.returned(right))
        stage.relaunch()
        assertFalse(signIn.returned(right))
        assertTrue(done is Done)
        assertEquals(1, stage.asked.size)
    }

    @Test
    fun aLateAnswerOrOneFromBeforeTheClockDoesNothing() = runBlocking {
        val began = stage.now
        val right = stage.begun()
        for (now in listOf(began + LASTS_MILLIS + 1, began - 1)) {
            stage.now = now
            assertFalse("$now", signIn.returned(right))
        }
        stage.now = began + LASTS_MILLIS
        assertTrue(signIn.returned(right))
    }

    @Test
    fun leavingBeforeTheFirstSignInNeedsNoFolder() {
        assertFalse(stage.folder.exists())
        assertTrue(stage.sealed.drop(SyncFile.ATTEMPT))
        assertFalse(stage.folder.exists())
    }

    @Test
    fun onlyTheCurrentAnswerCanBeKept() = runBlocking {
        signIn.returned(stage.begun())
        val old = (stage.rests() as Done).signedIn
        fun untouched() {
            assertEquals(Link.None, stage.files.link())
            assertFalse(stage.tokensFile.exists())
            assertFalse(stage.folder.resolve("sync-account").exists())
        }
        signIn.leave()
        assertEquals(Kept.NO, signIn.keep(old, firstConnect = true))
        untouched()
        val next = stage.begun()
        assertEquals(Kept.NO, signIn.keep(old, firstConnect = true))
        untouched()
        assertTrue(signIn.returned(next))
        val current = (stage.rests() as Done).signedIn
        assertEquals(Kept.NO, signIn.keep(old, firstConnect = true))
        untouched()
        assertEquals(Kept.YES, signIn.keep(current, firstConnect = true))
    }

    @Test
    fun aNewAttemptEndsTheOldOne() = runBlocking {
        val old = stage.begun("old")
        val new = stage.begun("new")
        assertFalse(signIn.returned(old))
        assertTrue(signIn.returned(new))
        stage.rests()
        assertEquals("new", stage.asked.single().form()["code"])
    }

    @Test
    fun anExchangeThatEndsAfterTheAttemptWasLeftChangesNothing() = runBlocking {
        for (state in listOf(Away, None)) {
            stage.asked.clear()
            val go = CompletableDeferred<Unit>()
            val answered = CompletableDeferred<Unit>()
            stage.reply = { go.await(); said(200, GRANT).also { answered.complete(Unit) } }
            signIn.returned(stage.begun())
            stage.awaitAsk()
            if (state == Away) signIn.begin() else signIn.leave()
            go.complete(Unit)
            withTimeout(10_000) { answered.await() }
            delay(300)
            assertEquals(state, signIn.state.value)
        }
        val left = stage.begun()
        signIn.leave()
        assertFalse(signIn.returned(left))
    }

    @Test
    fun theAttemptOutlivesTheApp() = runBlocking {
        val right = back(signIn.begin(17)!!, "code=made-up")
        stage.relaunch()
        assertEquals(None, signIn.state.value)
        assertTrue(signIn.returned(right))
        assertEquals(17L, (stage.rests() as Done).key)
    }

    @Test
    fun eachAnswerThatIsNoSignInSaysWhy() = runBlocking {
        for ((answer, why) in listOf("error=access_denied" to SignInFailure.DECLINED, "error=server_error" to SignInFailure.REFUSED, "code=" to SignInFailure.REFUSED)) {
            assertTrue(signIn.returned(back(signIn.begin()!!, answer)))
            assertEquals(answer, Failed(why), stage.rests())
        }
        assertEquals(0, stage.asked.size)
        val replies = mapOf(
            said(400) to SignInFailure.REFUSED, said(401) to SignInFailure.REFUSED, said(302) to SignInFailure.REFUSED, said(503) to SignInFailure.REFUSED,
            said(200, "{}") to SignInFailure.REFUSED, said(200, GRANT.replace("test-refresh-good", "")) to SignInFailure.REFUSED,
            said(200, GRANT.replace(ACCOUNT, "")) to SignInFailure.NO_ACCOUNT, HttpReply.Unreached(-1009) to SignInFailure.NO_ANSWER,
        )
        for ((reply, why) in replies) {
            stage.reply = { reply }
            assertTrue(signIn.returned(stage.begun()))
            assertEquals(Failed(why), stage.rests())
        }
    }

    @Test
    fun anAttemptThePhoneCannotKeepOrForgetIsNotUsed() = runBlocking {
        disk.attemptFails = true
        assertNull(signIn.begin())
        assertEquals(Failed(SignInFailure.NOT_KEPT), signIn.state.value)
        disk.attemptFails = false
        val right = stage.begun()
        disk.attemptFails = true
        assertTrue(signIn.returned(right))
        assertEquals(Failed(SignInFailure.NOT_KEPT), stage.rests())
        assertEquals(0, stage.asked.size)
    }

    @Test
    fun anotherAccountNeverTakesTheConnectedOnesPlace() = runBlocking {
        signIn.returned(stage.begun())
        assertEquals(Kept.YES, signIn.keep((stage.rests() as Done).signedIn, firstConnect = false))
        val before = stage.tokensFile.readText()
        stage.reply = { said(200, GRANT.replace(ACCOUNT, "dbid:another").replace("-good", "-other")) }
        signIn.returned(stage.begun())
        val another = (stage.rests() as Done).signedIn
        assertTrue(signIn.isAnotherAccount(another))
        assertEquals(Kept.OTHER_ACCOUNT, signIn.keep(another, firstConnect = false))
        assertEquals(before, stage.tokensFile.readText())
        assertEquals(ACCOUNT, (stage.files.link() as Link.Connected).account)
    }
}
