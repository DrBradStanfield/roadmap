package com.drstanfield.healthroadmap.cloud

import android.os.Process
import android.util.Log
import com.drstanfield.healthroadmap.bridge.CloudReason
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.engine.CloudPort
import com.drstanfield.healthroadmap.engine.EngineResult
import com.drstanfield.healthroadmap.engine.HttpRequest
import com.drstanfield.healthroadmap.engine.TokenAnswer
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.rows
import com.drstanfield.healthroadmap.record.valueOn
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC2 and AC6. The shipped engine, the app's sender and its sealed tokens, over a made-up Dropbox on a local socket. */
class DropboxOverTheWireTest {
    private val dropbox = FakeDropbox()
    private var good = "test-token-good"
    private var instead: (HttpRequest) -> Then? = { null }
    private val web = FakeWeb(::served)
    private val stage = SignInStage("DropboxOverTheWireTest")
    private val phones = mutableListOf<CloudPhone>()
    private val news = CopyOnWriteArrayList<String>()

    private fun served(request: HttpRequest): Then = instead(request) ?: synchronized(dropbox) {
        when {
            request.url.endsWith("/oauth2/token") -> answer(200, """{"access_token":"$good","expires_in":14400}""")
            request.headers["authorization"] != "Bearer $good" -> answer(401, """{"error_summary":"expired_access_token/"}""")
            else -> Then.Answer(dropbox.answer(request))
        }
    }

    private val tokens = DropboxTokens(stage.sealed, web.sender())
    private val port = object : CloudPort {
        override suspend fun accessToken(provider: String, force: Boolean): TokenAnswer = tokens.accessToken(force)
        override fun notify(event: String, payload: String, session: Int) {
            news += payload
        }
    }

    init {
        tokens.keep(SavedTokens("test-token-good", "test-refresh-good", Long.MAX_VALUE))
    }

    private suspend fun phone(name: String, value: Double, day: String) = CloudPhone("DropboxOverTheWireTest-$name", web.sender(), cloud = port).also { phone ->
        phones += phone
        val store = phone.store()
        assertEquals(SaveResult.Saved, store.create())
        assertEquals(SaveResult.Saved, store.save(EngineEdit.Units("si"), store.opened().seen))
        assertEquals(SaveResult.Saved, store.save(weight(value, day), store.opened().seen))
    }

    private fun uploads() = web.asked.count { it.url.endsWith("/upload") }

    @After
    fun leave() {
        phones.forEach { it.leave() }
        stage.leave()
        web.close()
    }

    @Test
    fun twoPhonesJoinOverASocketThroughAnExpiredTokenAndALostAnswer() = runBlocking {
        val first = phone("first", 80.0, "2026-10-01")
        val second = phone("second", 81.0, "2026-10-02")
        assertTrue(first.open(firstConnect = true) is EngineResult.Answer)
        good = "test-token-next"
        assertTrue(second.open(firstConnect = true) is EngineResult.Answer)
        assertEquals(1, web.asked.count { it.url.endsWith("/oauth2/token") })

        // The record lands and its answer does not.
        var lost = false
        instead = { request -> if (request.url.endsWith("/upload") && !lost) Then.HangUp.also { lost = true; dropbox.answer(request) } else null }
        assertTrue(first.edit(weight(82.0, "2026-10-03")) is EngineResult.Answer)
        for (phone in listOf(first, second, first, second)) {
            phone.ask(EngineDoor.CLOUD_FLUSH)
            phone.ask(EngineDoor.CLOUD_REFRESH)
        }
        assertTrue(lost)
        for (record in listOf(dropbox.record!!, first.record, second.record)) {
            assertEquals(listOf(80.0, 81.0, 82.0), listOf("2026-10-01", "2026-10-02", "2026-10-03").map { valueOn(record, "weight", it) })
            assertEquals("no row is doubled", 3, rows(record, "weight").size)
        }
        assertEquals(listOf(0, 0), listOf(first, second).map { it.port.pending("get") })
    }

    @Test
    fun eachRefusalLeavesThePhonesRecordAndSaysWhy() = runBlocking {
        val phone = phone("refused", 80.0, "2026-10-01")
        val before = phone.record
        val whys = mapOf(
            401 to CloudReason.SIGN_IN, 403 to CloudReason.SIGN_IN, 429 to CloudReason.UNREACHABLE, 500 to CloudReason.UNREACHABLE,
            503 to CloudReason.UNREACHABLE, 302 to CloudReason.UNREACHABLE,
        )
        for ((status, why) in whys) {
            instead = { if (it.url.endsWith("/oauth2/token")) null else answer(status, headers = mapOf("location" to "/elsewhere")) }
            assertEquals("$status", why, ((phone.open(firstConnect = true) as EngineResult.Failure).failure as EngineFailure.Cloud).reason)
        }
        instead = { if (it.url.endsWith("/oauth2/token")) answer(400) else answer(401) }
        assertEquals("an ended grant", CloudReason.SIGN_IN, ((phone.open(firstConnect = true) as EngineResult.Failure).failure as EngineFailure.Cloud).reason)
        assertEquals(0, web.asked.count { "elsewhere" in it.url })
        assertEquals(0, uploads())
        assertEquals(before, phone.record)
    }

    @Test
    fun aFullDropboxIsAskedOnceAndTheEditWaits() = runBlocking {
        val phone = phone("full", 80.0, "2026-10-01")
        phone.open(firstConnect = true)
        val before = uploads()
        instead = { if (it.url.endsWith("/upload")) answer(409, """{"error_summary":"path/insufficient_space/"}""") else null }
        phone.edit(weight(81.0, "2026-10-02"))
        phone.ask(EngineDoor.CLOUD_FLUSH)
        assertEquals(before + 1, uploads())
        assertTrue(phone.port.pending("get") > 0)
        assertEquals(81.0, valueOn(phone.record, "weight", "2026-10-02"))
    }

    @Test
    fun noSecretReachesALogAFileOrTheEngine() = runBlocking {
        Log.i("DropboxOverTheWireTest", "reading the log from here")
        val secrets = listOf("test-token-good", "test-refresh-good", "test-token-next", "made-up-code")
        stage.reply = { said(200, GRANT) }
        val address = stage.signIn.begin()!!
        val state = field(address, "state")
        stage.signIn.returned(back(address, "code=made-up-code"))
        val signedIn = (stage.rests() as SignInState.Done).signedIn
        val verifier = stage.asked.single().form().getValue("code_verifier")
        stage.signIn.keep(signedIn, firstConnect = true)
        val phone = phone("quiet", 80.0, "2026-10-01")
        phone.open(firstConnect = true)
        good = "test-token-next"
        val answers = listOf(phone.edit(weight(81.0, "2026-10-02")), phone.ask(EngineDoor.CLOUD_FLUSH), phone.ask(EngineDoor.CLOUD_REFRESH))
        instead = { Then.HangUp }
        stage.signIn.returned(stage.begun("made-up-code"))
        phone.open()

        val planted = secrets + state + verifier
        assertTrue("the wire carried them", web.asked.any { "test-token-next" in it.headers["authorization"].orEmpty() })
        val app = instrumentation.targetContext.dataDir
        val files = app.walkTopDown().filter { it.isFile && it.canRead() }.toList()
        assertTrue(files.any { it.name == "sync-tokens" })
        for (secret in planted) {
            for (file in files) assertFalse("$secret in ${file.name}", secret in file.readBytes().toString(Charsets.ISO_8859_1))
            assertFalse("$secret in the news", news.any { secret in it })
            assertFalse("$secret in an answer", answers.any { secret in "$it" })
        }
        val log = Runtime.getRuntime().exec(arrayOf("logcat", "-d", "--pid=${Process.myPid()}")).inputStream.use { it.readBytes().decodeToString() }
        assertTrue("the log was read", log.lines().size > 1)
        for (secret in planted + ACCOUNT) assertFalse("$secret in the log", secret in log)
    }
}
