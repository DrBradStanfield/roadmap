package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.TokenCause
import com.drstanfield.healthroadmap.record.CountingDisk
import com.drstanfield.healthroadmap.record.SyncFile
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val HOUR = 3_600_000L

/** US-83 AC6. The tokens of a connected Dropbox, sealed with a real Keystore key. */
class DropboxTokensTest {
    private val disk = CountingDisk()
    private val stage = SignInStage("DropboxTokensTest", disk)

    private suspend fun ask(force: Boolean = false): String = when (val answer = stage.tokens.accessToken(force)) {
        is TokenAnswer.Token -> answer.value
        is TokenAnswer.Failed -> answer.cause.wireName
    }

    private fun grant(access: String, refresh: String? = null) = said(200, """{"access_token":"$access","expires_in":14400${refresh?.let { ""","refresh_token":"$it"""" }.orEmpty()}}""")

    @Before
    fun signedIn() {
        assertTrue(stage.tokens.keep(SavedTokens("test-token-old", "test-refresh-old", stage.now + HOUR)))
    }

    @After
    fun leave() = stage.leave()

    @Test
    fun aTokenIsUsedUntilAMinuteBeforeItEnds() = runBlocking {
        stage.reply = { grant("test-token-new") }
        stage.now += HOUR - 60_001
        assertEquals("test-token-old", ask())
        assertEquals(0, stage.asked.size)
        stage.now += 1
        assertEquals("test-token-new", ask())
        stage.relaunch()
        assertEquals("kept for a relaunch", "test-token-new", ask())
        val sent = stage.asked.single()
        assertEquals(listOf("POST", "https://api.dropboxapi.com/oauth2/token"), listOf(sent.method, sent.url))
        assertEquals(mapOf("grant_type" to "refresh_token", "refresh_token" to "test-refresh-old", "client_id" to "xf96vqvjotm5xhx"), sent.form())
    }

    @Test
    fun theRefreshTokenStaysUnlessDropboxGivesAnother() = runBlocking {
        for ((given, next) in listOf(null to "test-refresh-old", "test-refresh-new" to "test-refresh-old", null to "test-refresh-new")) {
            stage.reply = { grant("test-token-new", given) }
            ask(force = true)
            assertEquals(next, stage.asked.last().form()["refresh_token"])
        }
    }

    @Test
    fun callersAtOnceShareOneRefresh() = runBlocking {
        stage.reply = { delay(200); grant("test-token-new") }
        assertEquals(List(5) { "test-token-new" }, List(5) { async { ask(force = true) } }.awaitAll())
        assertEquals(1, stage.asked.size)
    }

    @Test
    fun eachRefusalSaysWhyAndKeepsTheTokens() = runBlocking {
        val replies = mapOf(
            said(400) to "sign-in", said(401) to "sign-in", said(403) to "other", said(429) to "other", said(503) to "other", said(302) to "other",
            said(200, "{}") to "other", said(200, "not json") to "other", HttpReply.Unreached(-1009) to "no-answer",
        )
        for ((reply, why) in replies) {
            stage.reply = { reply }
            assertEquals(why, ask(force = true))
            assertEquals("test-token-old", ask())
        }
        stage.reply = { awaitCancellation() }
        val began = System.nanoTime()
        assertEquals("a refresh that never ends", "no-answer", ask(force = true))
        assertTrue(System.nanoTime() - began in 4_500_000_000..9_000_000_000)
    }

    @Test
    fun aRefreshNeverReplacesANewerSignIn() = runBlocking {
        val go = CompletableDeferred<Unit>()
        stage.reply = { go.await(); grant("test-token-late") }
        val refresh = async { ask(force = true) }
        stage.awaitAsk()
        stage.tokens.keep(SavedTokens("test-token-other", "test-refresh-other", stage.now + HOUR))
        go.complete(Unit)
        assertEquals("sign-in", refresh.await())
        assertEquals("test-token-other", ask())
        val again = async { ask(force = true) }
        stage.sealed.drop(SyncFile.TOKENS)
        assertEquals("sign-in", again.await())
        assertFalse(stage.tokensFile.exists())
    }

    @Test
    fun aLostKeyMeansSignInAgainAndASignInThenWorks() = runBlocking {
        stage.loseKey()
        assertEquals("sign-in", ask())
        assertEquals("sign-in", ask(force = true))
        assertEquals(0, stage.asked.size)
        assertTrue(stage.tokens.keep(SavedTokens("test-token-new", "test-refresh-new", stage.now + HOUR)))
        assertEquals("test-token-new", ask())
    }

    @Test
    fun aSealedFileReadsOnlyUnderItsOwnNameAndUnchanged() = runBlocking {
        val sealed = stage.tokensFile.readText()
        stage.attemptFile.writeText(sealed)
        assertNull(stage.sealed.read(SyncFile.ATTEMPT))
        for (text in listOf("", "AAAA", sealed.dropLast(8), sealed.replaceFirstChar { if (it == 'A') 'B' else 'A' })) {
            stage.tokensFile.writeText(text)
            assertEquals("sign-in", ask())
        }
        stage.tokensFile.writeText(sealed)
        assertEquals("test-token-old", ask())
        stage.tokens.keep(SavedTokens("test-token-old", "test-refresh-old", stage.now + HOUR))
        assertFalse("the same text is sealed anew", sealed == stage.tokensFile.readText())
    }

    @Test
    fun aTokenThatCannotBeKeptIsNotUsed() = runBlocking {
        stage.reply = { grant("test-token-new") }
        disk.tokensFail = true
        assertEquals(TokenCause.OTHER.wireName, ask(force = true))
        disk.tokensFail = false
        assertEquals("test-token-old", ask())
    }
}
