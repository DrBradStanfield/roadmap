package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.bridge.EngineBridge
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit.SECONDS
import okhttp3.Request
import org.junit.Assert.*
import org.junit.Test

// US-83 AC12
class ReleaseClientTest {
    private val root = "https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/ios/engine-release/bridge-${EngineBridge.BRIDGE}/"

    @Test fun updatesStayOff() {
        assertFalse(BuildConfig.ENGINE_UPDATES)
    }

    @Test fun onlyReleaseGetsReachTheTransport() {
        val client = releaseClient().newBuilder().addInterceptor { error("unexpected request") }.build()
        for (url in listOf(root + "other", root + "manifest.json?q", "https://example.invalid/manifest.json")) {
            val request = Request.Builder().url(url).build()
            assertThrows(IllegalArgumentException::class.java) { client.newCall(request).execute().close() }
        }
        val head = Request.Builder().url(root + "manifest.json").head().build()
        assertThrows(IllegalArgumentException::class.java) { client.newCall(head).execute().close() }
    }

    @Test fun onlyHostReachesTheSocket() {
        response(204, "No Content")
        response(302, "Found\r\nLocation: /elsewhere")
    }

    private fun response(code: Int, status: String) {
        ServerSocket(0, 2, InetAddress.getByName("127.0.0.1")).use { server ->
            server.soTimeout = 5000
            val client = releaseClient().newBuilder().addInterceptor { chain ->
                val local = chain.request().newBuilder().url("http://127.0.0.1:${server.localPort}/manifest.json")
                chain.proceed(local.build())
            }.build()
            val worker = Executors.newSingleThreadExecutor()
            try {
                val lines = worker.submit<List<String>> {
                    server.accept().use { socket ->
                        socket.soTimeout = 5000
                        val headers = socket.getInputStream().bufferedReader().lineSequence().takeWhile { it.isNotEmpty() }.toList()
                        socket.getOutputStream().write("HTTP/1.1 $code $status\r\nConnection: close\r\n\r\n".encodeToByteArray())
                        headers
                    }
                }
                val request = Request.Builder().url(root + "manifest.json").build()
                client.newCall(request).execute().use { assertEquals(code, it.code) }
                assertEquals(listOf("GET /manifest.json HTTP/1.1", "Host: 127.0.0.1:${server.localPort}"), lines.get(5, SECONDS))
                for (header in listOf("Host", "Cookie", "Authorization", "User-Agent")) {
                    val extra = request.newBuilder().header(header, "test").build()
                    assertThrows(IllegalStateException::class.java) { client.newCall(extra).execute().close() }
                }
            } finally {
                worker.shutdownNow()
            }
        }
    }
}
