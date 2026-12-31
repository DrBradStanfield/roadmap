package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.ReminderRefusal
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

/** Each door in each place, over every case, against what Node answered for the same bundle (android/scripts/engine-answers.ts). */
@RunWith(Parameterized::class)
class EngineParityTest(private val placeName: String, private val doorName: String) {

    @Test
    fun answersAsNodeDoes() = runBlocking {
        val here = Session.at(Place.all.first { it.name == placeName })
        val differences = cases.filter { it.door == doorName }.mapNotNull { case ->
            difference(here.node.getValue(case.id), here.host.call(door(case.door), case.args.map(::argument)))?.let { "${case.id}: $it" }
        }
        if (differences.isNotEmpty()) fail("${differences.size} differ\n" + differences.joinToString("\n"))
    }

    private fun difference(file: String, answer: EngineResult<DoorAnswer>): String? {
        val node = testText("answers/$file")
        if (file.endsWith(".failure")) {
            val failure = lenient.decodeFromString<EngineFailure>(node)
            val header = lenient.decodeFromString<ReminderRefusal>(node).reminderHeader
            return if (answer == EngineResult.Failure(failure, header?.eraseEpoch)) null else "node: $node, phone: $answer"
        }
        val phone = ((answer as? EngineResult.Answer)?.value as? DoorAnswer.Text)?.text ?: return "phone: $answer"
        if (phone == node) return null
        val at = phone.zip(node).indexOfFirst { (ours, theirs) -> ours != theirs }.takeIf { it >= 0 } ?: minOf(phone.length, node.length)
        return "at $at, node: …${around(node, at)}…, phone: …${around(phone, at)}…"
    }

    private fun around(text: String, at: Int): String = text.substring((at - 50).coerceAtLeast(0), (at + 50).coerceAtMost(text.length))

    private fun argument(arg: JsonElement): Any? = when (arg) {
        JsonNull -> null
        is JsonPrimitive -> if (arg.isString) arg.content else arg.booleanOrNull ?: arg.doubleOrNull
        is JsonObject -> arg["record"]?.let { testText("records/${it.jsonPrimitive.content}.json") }
            ?: arg["answerOf"]?.let { source -> answerOf(source.jsonPrimitive.content) }
            ?: arg.getValue("bytes").jsonArray.map { it.jsonPrimitive.int.toByte() }.toByteArray()
        else -> error("Not an argument: $arg")
    }

    private fun answerOf(id: String): String = testText("answers/${Session.at(Place.all.first { it.name == placeName }).node.getValue(id)}")

    @Serializable
    private class Case(val id: String, val door: String, val args: List<JsonElement>)

    private class Session(val place: Place) {
        val node: Map<String, String> = Json.decodeFromString(testText("${place.name}.json"))
        val host: EngineHost = runBlocking {
            place.moveIn()
            EngineHost.open(appText("engine-host.js"), appText("health-engine.js") + "\n" + testText("pins.js"), EnginePorts())
        }

        companion object {
            private var open: Session? = null

            fun at(place: Place): Session = open?.takeIf { it.place == place } ?: run {
                leave()
                Session(place).also { open = it }
            }

            fun leave() {
                open?.host?.close()
                open = null
            }
        }
    }

    companion object {
        private val lenient = Json { ignoreUnknownKeys = true }
        private val cases: List<Case> by lazy { Json.decodeFromString(testText("cases.json")) }

        private fun door(name: String) = EngineDoor.entries.first { it.wireName == name }

        @JvmStatic
        @Parameterized.Parameters(name = "{0} {1}")
        fun doors(): List<Array<String>> {
            assertEquals("Node answered for another engine: build again", appText("health-engine.js"), testText("answered-engine.js"))
            return Place.all.flatMap { place -> cases.map { it.door }.distinct().map { arrayOf(place.name, it) } }
        }

        @JvmStatic
        @AfterClass
        fun goHome() {
            Session.leave()
            Place.HOME.moveIn()
        }
    }
}
