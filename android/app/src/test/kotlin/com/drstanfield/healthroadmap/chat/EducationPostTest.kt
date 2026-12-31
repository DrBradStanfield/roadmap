package com.drstanfield.healthroadmap.chat

import java.net.InetAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.security.KeyPairGenerator
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import okhttp3.Dns
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** US-84 AC3–4. */
class EducationPostTest {
    @get:Rule val folder = TemporaryFolder()
    private val table = ChatTable(checkNotNull(javaClass.getResource("/shared-chat.json")).readText())
    private val pair = KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair()
    private val proof = Proof(pair.private, pair.public.encoded, emptyList())
    private val key = object : PhoneKey {
        override fun read() = proof
        override fun delete(): Unit = error("unexpected retirement")
        override fun create(challenge: ByteArray): Proof = error("unexpected registration")
    }

    private val part = """{"type":"text","text":"part"}""" + "\n"
    private val done = """{"type":"done","success":true,"content":"whole"}""" + "\n"
    private fun failed(word: String) = ChatReply.Failed(table.words(word), false)

    @Test fun onePostPerTurn() = runBlocking {
        exchange { call, shown ->
            sendPart()
            assertEquals(ChatReply.Text("part"), shown.await())
            assertFalse(call.isCompleted)
            send(done)
            assertEquals(ChatReply.Done("whole", false, null), call.await())
        }
        exchange { call, shown ->
            sendPart()
            assertEquals(ChatReply.Text("part"), shown.await())
            soTimeout = 1500
            call.cancel()
            assertEquals(-1, getInputStream().read())
            call.join()
            assertTrue(call.isCancelled)
        }
        exchange(timeoutMillis = 500) { call, _ ->
            assertEquals(failed("timeout"), call.await())
        }
        exchange(timeoutMillis = 500) { call, _ ->
            sendPart()
            assertEquals(failed("timeout"), call.await())
        }
        exchange { call, _ ->
            close()
            assertEquals(failed("network"), call.await())
        }
        exchange { call, _ ->
            sendPart()
            close()
            assertEquals(failed("cut"), call.await())
        }
        exchange { call, _ ->
            send("HTTP/1.1 302 Found\r\nLocation: /elsewhere\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            assertEquals(failed("TryAgainLater"), call.await())
        }
    }

    private suspend fun exchange(
        timeoutMillis: Long = 5000,
        respond: suspend Socket.(Deferred<ChatReply>, Deferred<ChatReply>) -> Unit,
    ) = withTimeout(10000) {
        ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")).use { server ->
            server.soTimeout = 5000
            val base = "http://chat.test:${server.localPort}"
            val client = EducationPost.client.newBuilder()
                .proxy(Proxy.NO_PROXY)
                .dns(object : Dns {
                    // Leave a second route to the same listener so a replay is observable.
                    override fun lookup(hostname: String) = listOf(server.inetAddress, server.inetAddress)
                })
                .readTimeout(timeoutMillis, TimeUnit.MILLISECONDS)
                .addInterceptor { chain ->
                    val request = chain.request()
                    chain.proceed(request.newBuilder().url(base + request.url.encodedPath).build())
                }.build()
            val files = ChatFiles(folder.newFolder()) {}
            files.agree()
            files.commit(proof.id, 1)
            val line = ChatLine(files, key, EducationPost(client), table, { _, _ -> """{"unitSystem":"si"}""" })
            val shown = CompletableDeferred<ChatReply>()
            val call = async(Dispatchers.IO) { line.ask(Question("?"), "record") { shown.complete(it) } }
            server.accept().use { socket ->
                socket.soTimeout = 5000
                socket.readPost()
                socket.respond(call, shown)
            }
            // Once the call ends, any second connection is already in the listen queue.
            server.soTimeout = 100
            assertThrows(SocketTimeoutException::class.java) { server.accept().close() }
            Unit
        }
    }

    private fun Socket.readPost() {
        val reader = getInputStream().bufferedReader(Charsets.ISO_8859_1)
        assertEquals("POST ${Route.Chat.path} HTTP/1.1", reader.readLine())
        val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
        val size = headers.single { it.startsWith("Content-Length:", true) }.substringAfter(':').trim().toInt()
        assertTrue(size > 0)
        repeat(size) { assertNotEquals(-1, reader.read()) }
    }

    private fun Socket.sendPart() {
        val size = (part + done).toByteArray().size
        send("HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nContent-Length: $size\r\nConnection: close\r\n\r\n$part")
    }

    private fun Socket.send(text: String) {
        getOutputStream().write(text.toByteArray())
    }
}
