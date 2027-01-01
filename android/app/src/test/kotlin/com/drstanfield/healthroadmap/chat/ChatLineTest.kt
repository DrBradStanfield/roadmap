package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.ChatMessage
import com.drstanfield.healthroadmap.bridge.UploadFlags
import java.io.BufferedReader
import java.io.File
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.time.Instant
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.ResponseBody.Companion.asResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.buffer
import okio.Buffer
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** US-84 AC2–4. */
class ChatLineTest {
    @get:Rule val folder = TemporaryFolder()
    private val table = ChatTable(checkNotNull(javaClass.getResource("/shared-chat.json")).readText())
    private val nonce = ByteArray(56) { (255 - it).toByte() }
    private val token = Base64.getUrlEncoder().withoutPadding().encodeToString(nonce)
    private val chain = listOf(byteArrayOf(-1), byteArrayOf(-2), byteArrayOf(-3))
    private lateinit var pair: KeyPair
    private var stored: Proof? = null
    private var generations = 0
    private var onRead: () -> Unit = {}
    private var onCreate: () -> Unit = {}
    private val key = object : PhoneKey {
        override fun read(): Proof? {
            onRead()
            return stored
        }
        override fun delete() { stored = null }
        override fun create(challenge: ByteArray): Proof {
            assertArrayEquals(nonce, challenge)
            onCreate()
            generations++
            pair = KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair()
            return Proof(pair.private, pair.public.encoded, chain).also { stored = it }
        }
    }

    private val routes = mutableListOf<Route>()
    private val counters = mutableListOf<String>()
    private var registration: Pair<Int, String>? = null
    private var reply = 200 to """{"success":true,"content":"whole"}"""
    private var media = "json"
    private var summary = """{"unitSystem":"si","extra":"omit"}"""
    private lateinit var sent: JsonObject
    private var onChat: suspend () -> Unit = {}
    private val server = object : ChatPost {
        override suspend fun <T> post(route: Route, bytes: ByteArray, headers: Map<String, String>,
                                      read: (Int, String?, BufferedReader) -> T): T {
            routes.add(route)
            val body = Json.parseToJsonElement(bytes.decodeToString()).jsonObject
            val (status, text) = when (route) {
                Route.Challenge -> 200 to """{"challenge":"$token"}"""
                Route.Register -> {
                    assertEquals(JsonPrimitive(token), body["challenge"])
                    assertEquals(listOf("/w==", "/g==", "/Q=="), body.getValue("x5c").jsonArray.map { it.jsonPrimitive.content })
                    registration ?: (200 to """{"success":true,"keyId":"${hash(pair.public.encoded)}"}""")
                }
                Route.Chat -> {
                    val count = headers.getValue("X-Android-Counter")
                    assertEquals(hash(pair.public.encoded), headers["X-Android-Key"])
                    assertEquals(count, files().counter(hash(pair.public.encoded)).toString())
                    val signature = Base64.getDecoder().decode(headers.getValue("X-Android-Signature"))
                    fun verifies(value: ByteArray) = Signature.getInstance("SHA256withECDSA").run {
                        initVerify(pair.public)
                        update("android\nPOST\n/api/android/v1/chat\n$count\n${hash(value)}".toByteArray())
                        verify(signature)
                    }
                    assertTrue(verifies(bytes))
                    assertFalse(verifies(bytes + 32.toByte()))
                    counters.add(count)
                    sent = body
                    onChat()
                    reply
                }
            }
            return read(status, media, text.reader().buffered())
        }
    }

    private fun hash(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    private fun files() = ChatFiles(folder.root) {}
    private fun line(disk: ChatFiles = files()) = ChatLine(disk, key, server, table, { record, time ->
        assertEquals("record", record)
        assertEquals(Instant.EPOCH, time)
        summary
    }, { Instant.EPOCH }, Dispatchers.Unconfined)

    private suspend fun ask() = line().ask(Question("?"), "record")
    private fun failed(word: String) = ChatReply.Failed(table.words(word), false)

    @Test fun prefersStrongBoxAndRequiresHardware() {
        val proof = key.create(nonce)
        val attempts = mutableListOf<Boolean>()
        assertSame(proof, hardwareProof({ fail() }) { attempts.add(it); proof })
        assertEquals(listOf(true), attempts)
        attempts.clear()
        assertSame(proof, hardwareProof(key::delete) {
            attempts.add(it)
            if (it) throw java.security.ProviderException()
            proof
        })
        assertEquals(listOf(true, false), attempts)
        assertNull(stored)
        assertThrows(IllegalStateException::class.java) { hardwareProof(key::delete) { null } }
    }

    @Test fun consentAndRequest() = runBlocking {
        val sender = line()
        assertTrue(routes.isEmpty())
        assertTrue(ask() is ChatReply.Failed)
        assertTrue(routes.isEmpty())
        files().agree()
        val history = List(22) { ChatMessage("", if (it % 2 == 0) "user" else "assistant", "$it", "") }
        val question = Question("  ?😀 ", finished = history)
        assertEquals(ChatReply.Done("whole", false, null), sender.ask(question, "record"))
        assertEquals(Route.entries, routes)
        assertEquals(JsonPrimitive("?😀"), sent["message"])
        assertEquals(question.conversation, UUID.fromString(sent.getValue("conversationId").jsonPrimitive.content))
        assertNotEquals(question.conversation, Question("?").conversation)
        assertEquals(setOf("unitSystem"), sent.getValue("guestInputs").jsonObject.keys)
        assertEquals(JsonPrimitive(true), sent["stream"])
        assertEquals(JsonPrimitive(1), sent["edits"])
        val rows = sent.getValue("history").jsonArray
        assertEquals(20, rows.size)
        assertEquals(Json.parseToJsonElement("""{"role":"user","content":"2"}"""), rows.first())
        files().withdraw()
        assertTrue(ask() is ChatReply.Failed)
        assertEquals(3, routes.size)
    }

    @Test fun refusesBeforeChallenge() = runBlocking {
        files().agree()
        for (bad in listOf("{}", "null", """{"unitSystem":0}""", """{"unitSystem":"si","x":"${"é".repeat(262144)}"}""")) {
            summary = bad
            assertEquals(failed("context"), ask())
        }
        summary = """{"unitSystem":"si"}"""
        val huge = ChatMessage("", "assistant", "x".repeat(2097152), "")
        assertEquals(failed("BadRequest"), line().ask(Question("?", finished = listOf(huge)), "record"))
        assertTrue(routes.isEmpty())
    }

    @Test fun withdrawBeforeEitherRegistrationPost() = runBlocking {
        files().agree()
        onRead = files()::withdraw
        assertEquals(failed("TryAgainLater"), ask())
        assertTrue(routes.isEmpty())

        files().agree()
        onRead = {}
        onCreate = files()::withdraw
        assertEquals(failed("TryAgainLater"), ask())
        assertEquals(listOf(Route.Challenge), routes)
        assertNull(stored)
    }

    @Test fun onlyPermanentReadFailuresReplaceThePair() = runBlocking {
        files().agree()
        ask()
        val original = checkNotNull(stored)
        routes.clear()
        onRead = { throw java.security.KeyStoreException() }
        assertEquals(failed("TryAgainLater"), ask())
        assertTrue(routes.isEmpty())
        assertSame(original, stored)
        assertEquals(1L, files().counter(original.id))
        onRead = {}
        assertTrue(ask() is ChatReply.Done)
        assertEquals(listOf("1", "2"), counters)

        routes.clear()
        onRead = { throw java.security.UnrecoverableKeyException() }
        assertTrue(ask() is ChatReply.Done)
        assertEquals(Route.entries, routes)
        assertNotSame(original, stored)
        assertEquals(listOf("1", "2", "1"), counters)
    }

    @Test fun lostPair() = runBlocking {
        files().agree()
        ask()
        key.delete()
        ask()
        assertTrue(File(folder.root, "chat-counter").delete())
        ask()
        assertEquals(3, generations)
        assertEquals(listOf("1", "1", "1"), counters)
    }

    @Test fun uncertainRegistration() = runBlocking {
        files().agree()
        registration = 409 to """{"reason":"duplicate"}"""
        assertEquals(failed("NewKeyNextTap"), ask())
        assertNull(stored)
        registration = 200 to """{"success":true,"keyId":"wrong"}"""
        assertTrue(ask() is ChatReply.Failed)
        assertNull(stored)
        assertEquals(4, routes.size)
        registration = null
        assertTrue(ask() is ChatReply.Done)
        assertEquals(3, generations)
    }

    @Test fun staleOrUnknownEndsAttempt() = runBlocking {
        files().agree()
        for (reason in listOf("unknown", "stale")) {
            reply = 401 to """{"reason":"$reason"}"""
            assertEquals(failed("NewKeyNextTap"), ask())
            assertNull(stored)
        }
        assertEquals(2, generations)
        assertEquals(listOf("1", "1"), counters)
    }

    @Test fun failuresSpendCounters() = runBlocking {
        files().agree()
        for ((status, reason, word) in listOf(
            Triple(429, "limit", "LimitReached"), Triple(503, "storage", "TryAgainLater"),
            Triple(503, "unavailable", "TryAgainLater"), Triple(400, "future", "TryAgainLater"),
        )) {
            reply = status to """{"reason":"$reason","error":"discard"}"""
            assertEquals(failed(word), ask())
        }
        assertEquals(1, generations)
        assertEquals(listOf("1", "2", "3", "4"), counters)
    }

    private class Killed : Error()

    @Test fun killedBetweenCommitAndSend() = runBlocking {
        files().agree()
        ask()
        val stopped = object : ChatPost {
            override suspend fun <T> post(route: Route, bytes: ByteArray, headers: Map<String, String>,
                                          read: (Int, String?, BufferedReader) -> T): T {
                assertEquals(Route.Chat, route)
                assertEquals("2", headers["X-Android-Counter"])
                throw Killed()
            }
        }
        val process = ChatLine(files(), key, stopped, table, { _, _ -> summary })
        try {
            process.ask(Question("?"), "record")
            fail()
        } catch (_: Killed) {}
        ask()
        assertEquals(listOf("1", "3"), counters)
    }

    @Test fun failedSyncAndStopAfterCommit() = runBlocking {
        files().agree()
        ask()
        val failedSync = ChatFiles(folder.root) { error("discard") }
        assertEquals(failed("TryAgainLater"), line(failedSync).ask(Question("?"), "record"))
        val stopped = ChatFiles(folder.root) { throw CancellationException() }
        try {
            line(stopped).ask(Question("?"), "record")
            fail()
        } catch (_: CancellationException) {}
        assertEquals(3L, files().counter(checkNotNull(stored).id))
        ask()
        assertEquals(listOf("1", "4"), counters)
    }

    @Test fun cancelledSendAndQueuedSender() = runBlocking(Dispatchers.Unconfined) {
        withQueuedSender {
            assertTrue(it.await() is ChatReply.Done)
            assertEquals(listOf("1", "2"), counters)
        }
    }

    @Test fun withdrawWhileQueued() = runBlocking(Dispatchers.Unconfined) {
        withQueuedSender(beforeRelease = { files().withdraw() }) {
            assertEquals(failed("TryAgainLater"), it.await())
            assertEquals(Route.entries, routes)
            assertEquals(1L, files().counter(checkNotNull(stored).id))
        }
    }

    private suspend fun withQueuedSender(
        beforeRelease: () -> Unit = {},
        checkSecond: suspend (Deferred<ChatReply>) -> Unit,
    ) = coroutineScope {
        files().agree()
        onChat = { awaitCancellation() }
        val first = launch(start = CoroutineStart.UNDISPATCHED) { ask() }
        assertEquals(listOf("1"), counters)
        onChat = {}
        val second = async(start = CoroutineStart.UNDISPATCHED) { ask() }
        assertEquals(Route.entries, routes)
        assertFalse(second.isCompleted)
        beforeRelease()
        first.cancelAndJoin()
        checkSecond(second)
    }

    @Test fun streamRequiresDone() = runBlocking {
        files().agree()
        media = "x-ndjson"
        val shown = mutableListOf<ChatReply>()
        reply = 200 to """{"type":"text","text":"part"}
{"success":true}"""
        assertEquals(failed("cut"), line().ask(Question("?"), "record") { shown.add(it) })
        assertEquals(listOf(ChatReply.Text("part")), shown)
        reply = 200 to (reply.second + "\n" + """{"type":"done","success":true,"content":"last"}""")
        assertEquals(ChatReply.Done("last", false, null), ask())
    }

    @Test fun uploadConsentAndCounterAreIndependentOfChatConsent() = runBlocking {
        val client = line()
        assertFalse(client.labsAgreed())
        client.agreeLabs()
        assertFalse(files().agreed())
        val pages = object : UploadFile {
            override val name = ""
            override val type = "application/json"
            private val data = """[{"text":"🌍"}]""".toByteArray()
            override val length = data.size.toLong()
            override fun bytes() = data.inputStream()
        }
        val body = LabBody(folder.newFile())
        val digest = body.prepare(pages, "si", UploadFlags(true, false, true))
        val bytes = Buffer().also { body.writeTo(it) }.readByteArray()
        assertTrue(body.isOneShot())
        assertEquals(bytes.size.toLong(), body.contentLength())
        assertEquals(hash(bytes), digest)
        val sent = Json.parseToJsonElement(bytes.decodeToString()).jsonObject
        assertEquals(setOf("pages", "unitSystem", "ownDates", "refusedRows"), sent.keys)
        client.openLab(digest) { headers ->
            assertEquals("1", headers["X-Android-Counter"])
            val proof = Base64.getDecoder().decode(headers.getValue("X-Android-Signature"))
            assertTrue(Signature.getInstance("SHA256withECDSA").run {
                initVerify(pair.public)
                update("android\nPOST\n/api/android/v1/lab-read\n1\n$digest".toByteArray())
                verify(proof)
            })
        }
        files().agree()
        client.withdrawLabs()
        assertFalse(files().labsAgreed())
        assertTrue(runCatching { client.openLab(digest) { } }.isFailure)
        ask()
        assertEquals(listOf("2"), counters)
    }

    /** US-83 AC20 */
    @Test fun refusedLabRetiresOnlyForTheNextTap() = runBlocking {
        val client = line()
        client.agreeLabs()
        val pages = object : UploadFile {
            override val name = ""
            override val type = "application/json"
            override val length = 2L
            override fun bytes() = "[]".byteInputStream()
        }
        var posts = 0
        val body = """{"reason":"unknown"}"""
        val http = EducationPost.client.newBuilder().addInterceptor { chain ->
            posts++
            okhttp3.Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1)
                .code(401).message("").body(body.toResponseBody()).build()
        }.build()
        val answer = LabRead(client, folder.root, http).send(pages, "si", UploadFlags(true, false, true))
        assertEquals(JsonPrimitive(body), answer["body"])
        assertEquals(1, posts)
        assertNull(stored)
        assertEquals(1, generations)
        client.openLab(hash(byteArrayOf())) { assertEquals("1", it["X-Android-Counter"]) }
        assertEquals(2, generations)
    }

    /** US-83 AC41 */
    @Test fun inboxSignsItsMarkWithoutGivingManualConsent() = runBlocking {
        val client = line()
        val http = EducationPost.client.newBuilder().addInterceptor { chain ->
            val request = chain.request()
            val data = Buffer().also { request.body!!.writeTo(it) }.readByteArray()
            val body = Json.parseToJsonElement(data.decodeToString()).jsonObject
            assertEquals(JsonPrimitive(true), body["inbox"])
            val signature = Base64.getDecoder().decode(request.header("X-Android-Signature")!!)
            assertTrue(Signature.getInstance("SHA256withECDSA").run {
                initVerify(pair.public)
                update("android\nPOST\n/api/android/v1/lab-read\n1\n${hash(data)}".toByteArray())
                verify(signature)
            })
            okhttp3.Response.Builder().request(request).protocol(okhttp3.Protocol.HTTP_1_1)
                .code(200).message("").body("answer".toResponseBody()).build()
        }.build()
        val read = LabRead(client, folder.root, http, InboxRequest(10000) { true })
        assertEquals(JsonPrimitive("answer"), read.send(emptyPages, "si", UploadFlags(true, false, true))["line"])
        assertFalse(client.labsAgreed())
    }

    private val emptyPages = object : UploadFile {
        override val name = ""
        override val type = "application/json"
        override val length = 2L
        override fun bytes() = "[]".byteInputStream()
    }

    /** US-83 AC41 */
    @Test fun inboxChecksAgainAfterWaitingForChat() = runBlocking(Dispatchers.Unconfined) {
        files().agree()
        onChat = { awaitCancellation() }
        val first = launch(start = CoroutineStart.UNDISPATCHED) { ask() }
        var allowed = true
        var posts = 0
        val http = object : okhttp3.Call.Factory {
            override fun newCall(request: okhttp3.Request): okhttp3.Call {
                posts++
                error("sent")
            }
        }
        val read = LabRead(line(), folder.root, http, InboxRequest(10000) { allowed })
        val next = async(start = CoroutineStart.UNDISPATCHED) { read.send(emptyPages, "si", UploadFlags(true, false, true)) }
        assertFalse(next.isCompleted)
        allowed = false
        first.cancelAndJoin()
        assertEquals(labFailure("unreachable"), next.await())
        assertEquals(0, posts)
        assertEquals(1L, files().counter(checkNotNull(stored).id))
    }

    /** US-83 AC41 */
    @Test fun permissionCanEndAfterSigningBeforeDispatch() = runBlocking {
        var allowed = true
        var posts = 0
        val client = EducationPost.client.newBuilder().addInterceptor {
            posts++
            error("sent")
        }.build()
        val http = object : okhttp3.Call.Factory {
            override fun newCall(request: okhttp3.Request): okhttp3.Call {
                allowed = false
                return client.newCall(request)
            }
        }
        val read = LabRead(line(), folder.root, http, InboxRequest(10000) { allowed })
        assertEquals(labFailure("unreachable"), read.send(emptyPages, "si", UploadFlags(true, false, true)))
        assertFalse(allowed)
        assertEquals(0, posts)
    }

    /** US-83 AC41 */
    @Test fun engineLimitCancelsOpeningAndReading() = runBlocking {
        val client = line()
        client.openLab(hash(byteArrayOf()), { true }) { }
        for (opening in listOf(true, false)) {
            var interrupted = false
            val http = EducationPost.client.newBuilder().addInterceptor { chain ->
                fun stall(): Nothing {
                    val until = System.nanoTime() + 3_000_000_000L
                    while (!chain.call().isCanceled() && System.nanoTime() < until) Thread.sleep(5)
                    interrupted = chain.call().isCanceled()
                    throw java.io.IOException()
                }
                if (opening) stall()
                val source = object : okio.ForwardingSource(Buffer()) {
                    override fun read(sink: Buffer, byteCount: Long): Long = stall()
                }
                okhttp3.Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1)
                    .code(200).message("").body(source.buffer().asResponseBody()).build()
            }.build()
            val read = LabRead(client, folder.root, http, InboxRequest(300) { true })
            val result = withContext(Dispatchers.IO) { read.send(emptyPages, "si", UploadFlags(true, false, true)) }
            assertTrue(interrupted)
            assertEquals(labFailure("timeout"), result)
        }
    }

    @Test fun readIgnoresKeepAlivesAndPreservesUnicode() {
        val opening = "{\"accepted\":true}\r\n \t\n"
        assertNull(lastLabLine(Buffer().writeUtf8(opening)))
        val result = "{\"body\":\"a\u2028b\"}"
        assertEquals(result, lastLabLine(Buffer().writeUtf8(opening + result + "\r\n\n")))
        assertEquals(result, lastLabLine(Buffer().writeUtf8(opening + result)))
    }

    @Test fun onlyOneShotEducationPosts() {
        assertFalse(EducationPost.client.followRedirects)
        assertFalse(EducationPost.client.followSslRedirects)
        assertTrue("another address may be tried before anything is sent", EducationPost.client.retryOnConnectionFailure)
        val bytes = "😀".toByteArray()
        for (route in Route.entries) {
            val request = EducationPost.request(route, bytes, emptyMap())
            assertEquals("POST", request.method)
            assertEquals("https://health-tool-edu.fly.dev${route.path}", request.url.toString())
            val body = checkNotNull(request.body)
            assertTrue(body.isOneShot())
            val sink = Buffer()
            body.writeTo(sink)
            assertArrayEquals(bytes, sink.readByteArray())
        }
    }
}
