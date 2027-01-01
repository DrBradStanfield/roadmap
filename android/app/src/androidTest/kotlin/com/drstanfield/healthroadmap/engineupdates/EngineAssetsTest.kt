package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EnginePorts
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.testText
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class EngineAssetsTest {
    @Serializable private class Table(val publicKey: String, val now: String, val vectors: List<Vector>)
    @Serializable private class Vector(val bytes: String, val signature: String, val accepted: Boolean)

    @Test fun bundledFactsAndPins() = runBlocking {
        val facts = Json.decodeFromString<Bundled>(appText("health-engine.json"))
        val pins = Json.decodeFromString<Map<String, String>>(appText("engine-pins.json"))
        assertEquals(setOf("daily", "cold", "ci"), pins.keys)
        Verifier(facts, pins)
        val source = appText("health-engine.js") +
            "\nif (HealthEngine.schemaVersion !== ${facts.schemaVersion}) throw Error('schema');"
        EngineHost.open(appText("engine-host.js"), source, EnginePorts()).use {
            assertEquals(facts.version.toString(), it.version)
        }
    }

    @Test fun signedVectorsOnThePhone() {
        val table = Json { ignoreUnknownKeys = true }.decodeFromString<Table>(testText("engine-update-cases.json"))
        val facts = Json.decodeFromString<Bundled>(appText("health-engine.json"))
        val verifier = Verifier(facts, mapOf("test" to table.publicKey))
        for (row in table.vectors) {
            val result = runCatching {
                verifier.verify(row.bytes.encodeToByteArray(), row.signature.encodeToByteArray(), Instant.parse(table.now))
            }
            assertEquals(row.bytes, row.accepted, result.isSuccess)
        }
    }

    @Test fun onlyNumericEngineMinutesOverrideTheDefaultUS83AC12() = runBlocking {
        for ((value, seconds) in listOf("undefined" to 300L, "'20'" to 300L, "20" to 1200L)) {
            val source = appText("health-engine.js") + "\nHealthEngine.updateCheckMinutes = $value; void 0"
            EngineHost.open(appText("engine-host.js"), source, EnginePorts()).use {
                assertEquals(seconds, it.updateInterval)
            }
        }
    }
}
