package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.RefusalReason
import com.drstanfield.healthroadmap.chat.ChatTable
import com.drstanfield.healthroadmap.chat.Question
import com.drstanfield.healthroadmap.engine.EngineClient.Companion.wire
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.changed
import java.time.Instant
import java.util.Locale
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EngineClientTest {
    private val host = runBlocking { EngineHost.open(instrumentation.targetContext.assets) }
    private val client = EngineClient(host, "parity")
    private val now = Instant.parse("2026-10-21T12:30:00Z")
    private val sample = testText("records/sample.json")
    private val seen = Seen("", 0, "si", "nmol/L", emptyMap())
    private val spoken = Locale.getDefault()

    @After
    fun leave() {
        Place.HOME.moveIn()
        Locale.setDefault(spoken)
        host.close()
    }

    @Test
    fun chatKeepsOnlyTheLabDateMark() = runBlocking {
        val table = ChatTable(appText("shared-chat.json"))
        val records = Json.parseToJsonElement(testText("chat-records.json")).jsonObject
        suspend fun sent(key: String): JsonObject {
            val summary = client.chatContext(records.getValue(key).toString(), now)
            val body = table.body(Question("test"), summary)
            return Json.parseToJsonElement(body.decodeToString()).jsonObject.getValue("guestInputs").jsonObject
        }
        val current = sent("current")
        assertTrue("labEgfr" in current)
        assertTrue(current == sent("baseline"))
        assertTrue("highPotassium" !in current && "labEgfrOutdated" !in current)
        val outdated = sent("outdated")
        assertTrue("highPotassium" !in outdated)
        assertEquals(JsonPrimitive(true), outdated["labEgfrOutdated"])
    }

    @Test
    fun onlyTheCheckedHeaderSurvivesANewerRecord() = runBlocking {
        val version = changed(sample, "schemaVersion") { JsonPrimitive(99) }
        val newer = changed(version, "meta") { JsonObject(it.jsonObject + ("eraseEpoch" to JsonPrimitive(4))) }
        val result = client.reminders(newer, now) as EngineResult.Failure
        assertEquals(RefusalReason.RECORD_TOO_NEW, (result.failure as EngineFailure.Refused).reason)
        assertEquals(4L, result.reminderEpoch)
    }

    @Test
    fun aSavedWeightShowsInTheNextScreen() = runBlocking {
        val weight = EngineEdit.Add(metric = "weight", value = 81.5, day = "2026-10-20")
        val saved = checkNotNull((client.edit(sample, weight, seen, now) as EngineResult.Answer).value.record)
        val screen = (client.screen(saved, now, market = "NZ") as EngineResult.Answer).value
        assertEquals("81.5", screen.myData.vitals.first { it.metric == "weight" }.latest?.value)

        val again = client.edit(saved, weight.copy(value = 82.0), seen, now) as EngineResult.Failure
        assertEquals(RefusalReason.SLOT_OCCUPIED, (again.failure as EngineFailure.Refused).reason)
    }

    @Test
    fun anOpenEngineFollowsThePhoneToANewZone() = runBlocking {
        val days = listOf("Pacific/Auckland", "America/New_York").map { zone ->
            Place(zone, zone, "en-US").moveIn()
            val saved = checkNotNull((client.edit(sample, EngineEdit.Add("weight", 81.5), seen, now) as EngineResult.Answer).value.record)
            val rows = Json.parseToJsonElement(saved).jsonObject.getValue("measurements").jsonArray
            rows.last().jsonObject.getValue("recordedAt").jsonPrimitive.content.take(10)
        }
        assertEquals(listOf("2026-10-22", "2026-10-21"), days)
    }

    @Test
    fun aNewRecordsUnitsAreThePhonesOwn() {
        val systems = mapOf(
            "en-US" to ("ussystem" to "ussystem"), "en-GB" to ("uksystem" to "uksystem"), "en-NZ" to ("metric" to "metric"),
            "en-US-u-ms-metric" to ("metric" to "ussystem"), "en-NZ-u-ms-ussystem" to ("ussystem" to "metric"),
        )
        for ((tag, systemAndRegion) in systems) Locale.forLanguageTag(tag).run { assertEquals(tag, systemAndRegion, measurement() to regionMeasurement()) }
    }

    @Test
    fun theInstantIsWrittenTheSameInEveryLanguage() {
        for (language in listOf("en-US", "en-NZ", "de-DE", "ar-EG")) {
            Locale.setDefault(Locale.forLanguageTag(language))
            assertEquals("2026-10-21T12:30:00.000Z", now.wire())
        }
    }

    @Test
    fun theVersionIsTheBundles() = assertTrue(host.version, Regex("20\\d{10}").matches(host.version))
}
