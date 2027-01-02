package com.drstanfield.healthroadmap.engine

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class EngineWordsTest {
    private suspend fun engine(door: String): EngineHost {
        val change = "\nHealthEngine = Object.assign({}, HealthEngine, {phoneWordsJson: $door}); void 0"
        return EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + change, EnginePorts())
    }

    @Test fun aReplacementBringsItsOwnWordsUS83AC57() = runBlocking {
        val packaged = appText("phone-words.json")
        fun answering(label: String) = "() => ({ok:true, value:JSON.stringify({common:{save:'$label'}})})"
        engine(answering("First")).use { first ->
            val client = EngineClient(first.parts(packaged), "")
            val original = checkNotNull(client.words)
            for ((door, expected) in listOf(answering("Second") to "Second", "undefined" to "Save", "() => { throw Error() }" to "Save")) {
                engine(door).use { next ->
                    client.replace(next.parts(packaged))
                    assertEquals(expected, checkNotNull(client.words).phoneWord("common.save"))
                    assertEquals("First", original.phoneWord("common.save"))
                }
            }
        }
    }
}
