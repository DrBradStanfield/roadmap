package com.drstanfield.healthroadmap.engine

import android.util.Log
import com.drstanfield.healthroadmap.bridge.EngineDoor
import kotlin.time.measureTime
import kotlin.time.measureTimedValue
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Test

/** Writes the times to the log under "EngineSpeed". It holds no limit: an emulator is not a phone. */
class EngineSpeedTest {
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
