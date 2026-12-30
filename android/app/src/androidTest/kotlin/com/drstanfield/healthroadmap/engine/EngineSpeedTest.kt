package com.drstanfield.healthroadmap.engine

import android.util.Log
import com.drstanfield.healthroadmap.bridge.EngineDoor
import java.time.LocalDate
import kotlin.time.measureTime
import kotlin.time.measureTimedValue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertTrue
import org.junit.Test

/** Writes the times to the log under "EngineSpeed". It holds no limit: an emulator is not a phone. */
class EngineSpeedTest {
    private fun longer(record: String): String {
        val file = Json.parseToJsonElement(record).jsonObject
        val rows = List(3_000) { at ->
            val day = LocalDate.parse("2026-10-20").minusDays(at.toLong()).toString()
            val words = mapOf(
                "id" to "w-$at", "metricType" to "weight", "recordedAt" to day, "createdAt" to "${day}T07:00:00.000Z",
                "source" to "manual", "status" to "active",
            )
            JsonObject(words.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(70 + at % 9)))
        }
        return JsonObject(file + ("measurements" to JsonArray(file.getValue("measurements").jsonArray + rows))).toString()
    }

    @Test
    fun loadAndDraw() = runBlocking {
        val prelude = appText("engine-host.js")
        val engine = appText("health-engine.js")
        val sample = testText("records/sample.json")
        for ((name, record) in listOf("sample" to sample, "sample + 3,000 rows" to longer(sample))) {
            val (host, load) = measureTimedValue { EngineHost.open(prelude, engine, EnginePorts()) }
            val draws = List(6) {
                measureTime {
                    val answer = host.call(EngineDoor.SCREEN_JSON, listOf(record, "2026-10-21T12:30:00.000Z", "parity", "{}"))
                    assertTrue(answer.toString().take(200), answer is EngineResult.Answer)
                }.inWholeMilliseconds
            }
            Log.i("EngineSpeed", "$name: load ${load.inWholeMilliseconds} ms, first draw ${draws.first()} ms, later draws ${draws.drop(1)} ms")
            host.close()
        }
    }
}
