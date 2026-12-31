package com.drstanfield.healthroadmap.cloud

import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpRequest
import java.io.BufferedInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** What the server does with a request it has read whole. */
internal sealed interface Then {
    class Answer(val reply: HttpReply.Answered) : Then

    /** Closes the connection without a word. */
    data object HangUp : Then

    /** Says nothing until the other side goes away. */
    data object Hold : Then
}

internal fun answer(status: Int, body: String = "", headers: Map<String, String> = emptyMap()) = Then.Answer(HttpReply.Answered(status, "Made up", headers, body.encodeToByteArray()))

/** A web server on this phone's own address, which stands in for every host the app asks. */
internal class FakeWeb(private val then: (HttpRequest) -> Then) : AutoCloseable {
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val open = CopyOnWriteArrayList<Socket>()

    /** Each request read whole. Its url is the one the app asked for. */
    val asked = CopyOnWriteArrayList<HttpRequest>()
    @Volatile var hungUpOn = 0

    init {
        thread(isDaemon = true) {
            while (!server.isClosed) {
                val socket = runCatching { server.accept() }.getOrNull() ?: break
                open += socket
                thread(isDaemon = true) { runCatching { serve(socket) } }
            }
        }
    }

    fun sender(readMillis: Int = 10_000) = PhoneSender(readMillis) {
        URL("http://127.0.0.1:${server.localPort}/${it.host}${it.file}").openConnection() as HttpURLConnection
    }

    private fun serve(socket: Socket): Unit = socket.use {
        val input = BufferedInputStream(it.getInputStream())
        while (true) {
            val (method, path) = input.line()?.split(" ") ?: return
            val headers = generateSequence { input.line()?.ifEmpty { null } }.associate { line -> line.substringBefore(": ").lowercase() to line.substringAfter(": ") }
            val body = ByteArray(headers["content-length"]?.toInt() ?: 0)
            var read = 0
            while (read < body.size) read += input.read(body, read, body.size - read).also { count -> check(count > 0) }
            val request = HttpRequest(method, "https:/$path", headers, body)
            asked += request
            when (val next = then(request)) {
                Then.HangUp -> return
                Then.Hold -> {
                    if (runCatching { input.read() }.getOrDefault(-1) == -1) hungUpOn++
                    return
                }
                is Then.Answer -> next.reply.run {
                    val lines = this.headers.map { (name, value) -> "$name: $value\r\n" }.joinToString("")
                    val head = "HTTP/1.1 $status $statusText\r\n${lines}content-length: ${this.body.size}\r\n\r\n"
                    socket.getOutputStream().run { write(head.encodeToByteArray() + next.reply.body); flush() }
                }
            }
        }
    }

    private fun InputStream.line(): String? {
        val text = StringBuilder()
        while (true) {
            val next = read()
            if (next == -1) return null
            if (next == '\n'.code) return text.toString().trimEnd('\r')
            text.append(next.toChar())
        }
    }

    override fun close() {
        server.close()
        open.forEach { runCatching { it.close() } }
    }
}

internal fun HttpRequest.form(): Map<String, String> =
    body!!.decodeToString().split("&").associate { URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
