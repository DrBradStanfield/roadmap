package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.CloudStepEffect
import com.drstanfield.healthroadmap.engineupdates.Swap
import com.drstanfield.healthroadmap.engineupdates.SwapFacts
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC6. health-core's tables, stepped from Kotlin through the engine's door. */
class CloudStepTest {
    private fun table(name: String) = Json.parseToJsonElement(testText("$name-cases.json")).jsonObject
    private fun JsonObject.word(name: String) = getValue(name).jsonPrimitive.contentOrNull

    private fun steps(run: suspend (EngineClient) -> Unit) = runBlocking {
        EngineHost.open(instrumentation.targetContext.assets).use { run(EngineClient(it, "phone")) }
    }

    @Test
    fun theConnectionSteps() = steps { engine ->
        val table = table("cloud-connection")
        val states = table.getValue("states").jsonObject
        val events = table.getValue("events").jsonObject
        for (row in table.getValue("cases").jsonArray.map { it.jsonObject }) {
            val at = "${row["state"]} ${row["event"]}"
            val step = engine.cloudStep("${buildJsonObject {
                put("ask", "connection")
                put("state", "${states.getValue(row.word("state")!!)}")
                put("event", events.getValue(row.word("event")!!))
            }}") as CloudStep.Connection
            assertEquals(at, row["next"], Json.parseToJsonElement(step.state))
            // US-83 AC12
            val expectedSwap = if (row.getValue("next").jsonObject.word("kind") == "phone") Swap.InPlace else Swap.Wait
            assertEquals(at, expectedSwap, SwapFacts(connection = step).decision())
            assertEquals(at, onThisPhone(row.getValue("effects")), Json.parseToJsonElement(Json.encodeToString(step.effects)))
            assertEquals(at, row.word("signInKey"), "${step.signInKey}")
            for ((pending, key) in listOf(false to "status", true to "statusPending")) {
                val expected = row.getValue(key).jsonObject
                val status = engine.cloudStep("""{"ask":"status","state":${JsonPrimitive(step.state)},"pending":$pending}""")
                assertEquals("$at $key", CloudStep.Status(expected.word("kind")!!, expected["at"]?.jsonPrimitive?.double, expected["problem"]), status)
            }
        }
    }

    /** The table holds the iPhone's sentence. */
    private fun onThisPhone(effects: JsonElement) = Json.parseToJsonElement("$effects".replace("this iPhone", "this phone"))

    @Test
    fun theLeavingSteps() = steps { engine ->
        val table = table("cloud-leave")
        val states = table.getValue("states").jsonObject
        for (row in table.getValue("cases").jsonArray.map { it.jsonObject }) {
            val step = engine.cloudStep("${buildJsonObject {
                put("ask", "leave")
                put("state", "${states.getValue(row.word("state")!!)}")
                put("event", row.getValue("event"))
            }}") as CloudStep.Leave
            assertEquals(row["next"], Json.parseToJsonElement(step.state))
            assertEquals(row.getValue("next").jsonObject.word("kind"), step.step)
        }
        for (row in table.getValue("presses").jsonArray.map { it.jsonObject }) {
            val step = engine.cloudStep("${buildJsonObject {
                put("ask", "press")
                put("state", "${states.getValue(row.word("state")!!)}")
                put("connected", row.getValue("connected"))
                put("purpose", row.getValue("purpose"))
            }}")
            val press = row.getValue("press").jsonObject
            assertEquals("$row", CloudStep.Press(press.word("kind")!!, press["acknowledging"]?.jsonPrimitive?.boolean ?: false), step)
        }
        for (row in table.getValue("leaves").jsonArray.map { it.jsonObject }) {
            val back = engine.cloudStep("${buildJsonObject {
                put("ask", "heldBack")
                put("held", row.getValue("held"))
                put("acknowledging", row.getValue("acknowledging"))
            }}") as CloudStep.Outcome
            val left = if (back.outcome != null) back else engine.cloudStep("${buildJsonObject {
                put("ask", "afterClose")
                put("close", row.getValue("close"))
                put("forSwitch", row.getValue("forSwitch"))
            }}")
            val outcome = row.getValue("outcome").jsonObject
            assertEquals("$row", CloudStep.Outcome(outcome.word("kind"), outcome["copied"]?.jsonPrimitive?.boolean ?: false), left)
        }
    }

    @Test
    fun anotherAccountIsRefusedInThisPhonesWords() = steps { engine ->
        val opened = table("cloud-connection").getValue("states").jsonObject.getValue("openClean")
        val step = engine.cloudStep("""{"ask":"connection","state":${JsonPrimitive("$opened")},"event":{"type":"signInReturned","key":2,"provider":"dropbox","otherAccount":true}}""")
        val refused = (step as CloudStep.Connection).effects.single() as CloudStepEffect.Refuse
        assertEquals("That is a different Dropbox account from the one this phone syncs with. To use it, disconnect first, then connect it.", refused.message)
    }
}
