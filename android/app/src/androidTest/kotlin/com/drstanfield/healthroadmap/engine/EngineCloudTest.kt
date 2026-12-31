package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.CloudReason
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.record.RecordResult.Reason
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The shipped engine opening a made-up Dropbox: tokens, requests, bytes out and the phone's file, end to end. */
class EngineCloudTest {
    private val original = ByteArray(256) { it.toByte() }
    private val sent = CopyOnWriteArrayList<HttpRequest>()
    private val document = """{"id":"d1","kind":"clinic_letter","title":"Letter","documentDate":"2026-09-14","contentMarkdown":"",
        "sourceFileName":"Letter.pdf","fileRef":"documents/d1.pdf","createdAt":"2026-09-14T00:00:00.000Z",
        "updatedAt":"2026-09-14T00:00:00.000Z"}"""

    private object SignedIn : CloudPort {
        override suspend fun accessToken(provider: String, force: Boolean) = TokenAnswer.Token("made-up-token")
        override fun notify(event: String, payload: String, session: Int) = Unit
    }

    private class MemoryPhone : PhoneFiles {
        var record: String? = null
        override fun read() = record
        override fun write(text: String): Reason? = null.also { record = text }
        override fun remove() {
            record = null
        }
        override fun pending(op: String) = 0
        override fun pendingErase(write: String?, expected: String?) = ""
    }

    private fun dropbox(record: String) = HttpSender { request ->
        sent += request
        val asked = Json.parseToJsonElement(request.headers.getValue("dropbox-api-arg")).jsonObject
        val path = asked.getValue("path").jsonPrimitive.content
        when {
            path == "/health-roadmap.json" -> found(record.encodeToByteArray())
            path.endsWith(".pdf") -> found(original)
            else -> HttpReply.Answered(409, "conflict", emptyMap(), """{"error_summary":"path/not_found/"}""".encodeToByteArray())
        }
    }

    private fun found(body: ByteArray) = HttpReply.Answered(200, "ok", mapOf("dropbox-api-result" to """{"rev":"1"}"""), body)

    @Test
    fun aDocumentsOriginalComesBackByteForByte() = runBlocking {
        val sample = Json.parseToJsonElement(testText("records/sample.json")).jsonObject
        val record = JsonObject(sample + ("documents" to Json.parseToJsonElement("[$document]"))).toString()
        val phone = MemoryPhone()
        EngineHost.open(instrumentation.targetContext.assets, EnginePorts(dropbox(record), SignedIn, phone)).use { host ->
            val shut = host.call(EngineDoor.DOCUMENT_ORIGINAL, listOf("d1")) as EngineResult.Failure
            assertEquals(CloudReason.NOT_OPEN, (shut.failure as EngineFailure.Cloud).reason)

            val opened = host.call(EngineDoor.CLOUD_OPEN, listOf("dropbox", "parity", false, false))
            assertTrue(opened.toString(), opened is EngineResult.Answer)
            val answer = host.call(EngineDoor.DOCUMENT_ORIGINAL, listOf("d1"))
            val bytes = ((answer as? EngineResult.Answer)?.value as? DoorAnswer.Bytes)?.bytes
            assertArrayEquals(answer.toString(), original, bytes)
        }
        assertTrue(sent.all { it.headers["Authorization"] == "Bearer made-up-token" })
        assertTrue(phone.record.orEmpty().contains("\"d1\""))
    }

    @Test
    fun aPortThatThrowsIsAFailureAndTheEngineGoesOn() = runBlocking {
        val private = "made-up-path"
        val offline = HttpSender { throw IOException(private) }
        val lockedOut = object : CloudPort by SignedIn {
            override suspend fun accessToken(provider: String, force: Boolean): TokenAnswer = throw IllegalStateException(private)
        }
        val fullPhone = object : PhoneFiles by MemoryPhone() {
            override fun write(text: String): Reason? = throw IOException(private)
            override fun pending(op: String): Int = throw IllegalStateException(private)
        }
        for (ports in listOf(EnginePorts(offline, SignedIn), EnginePorts(offline, lockedOut), EnginePorts(offline, SignedIn, fullPhone))) {
            EngineHost.open(instrumentation.targetContext.assets, ports).use { host ->
                val opened = host.call(EngineDoor.CLOUD_OPEN, listOf("dropbox", "parity", false, false))
                assertTrue(opened.toString(), opened !is EngineResult.Answer)
                val after = host.call(EngineDoor.DOCUMENT_ORIGINAL, listOf("d1"))
                assertTrue(after.toString(), after is EngineResult.Failure)
                for (answer in listOf(opened, after)) assertFalse("$answer", private in "$answer")
            }
        }
    }
}
