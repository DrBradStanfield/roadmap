package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.CloudStepEffect
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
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
            assertEquals(at, onThisPhone(row.getValue("effects")), Json.parseToJsonElement(Json.encodeToString(step.effects)))
            assertEquals(at, row.word("signInKey"), "${step.signInKey}")
            val status = engine.cloudStep("""{"ask":"status","state":${JsonPrimitive(step.state)},"pending":true}""") as CloudStep.Status
            assertEquals(at, row.getValue("statusPending").jsonObject.word("kind"), status.status)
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
