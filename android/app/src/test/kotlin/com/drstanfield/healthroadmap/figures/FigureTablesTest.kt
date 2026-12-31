package com.drstanfield.healthroadmap.figures

import com.drstanfield.healthroadmap.bridge.LibraryFigureArt
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-77 AC38 and AC54: what a figure is at each moment, and how its loop moves, against health-core's own tables. */
class FigureTablesTest {
    private fun table(name: String): JsonElement = Json.parseToJsonElement(checkNotNull(javaClass.getResource("/$name.json")).readText())
    private fun JsonObject.at(key: String) = getValue(key)
    private val JsonElement.number get() = jsonPrimitive.double
    private val JsonElement.word get() = jsonPrimitive.content

    @Test
    fun aSceneReadsOnlyWhenItKeepsToTheFormat() {
        val table = table("figure-scene-cases").jsonObject
        val cases = table.at("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 20)
        for (case in cases) {
            val art = JsonObject(listOf("palette", "contrastWeight", "minimumStroke").associateWith { case[it] ?: table.at(it) } + ("scene" to case.at("scene")))
            assertEquals(case.at("name").word, case.at("reads").jsonPrimitive.boolean, Figure.of(Json.decodeFromJsonElement<LibraryFigureArt>(art)) != null)
        }
    }

    @Test
    fun aTrackIsWhereHealthCoreSaysAtEveryMoment() {
        val table = table("figure-sample-cases").jsonObject
        val times = table.at("times").jsonArray.map { it.number }
        val phases = Json.decodeFromJsonElement(MapSerializer(String.serializer(), Phase.serializer()), table.at("phases"))
        val reader = FigureScene.reader(phases)
        val cases = table.at("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 30)
        for ((index, case) in cases.withIndex()) {
            val values = case.at("values").jsonArray
            val sampled: (Double) -> List<Double> = if (values[0] is JsonPrimitive) {
                reader.decodeFromJsonElement(TrackReader(1, phases, ::Amount), case.at("track")).let { track -> { listOf(track.at(it)) } }
            } else {
                reader.decodeFromJsonElement(TrackReader(2, phases, ::Spot), case.at("track")).let { track -> { listOf(track.x(it), track.y(it)) } }
            }
            for ((t, wanted) in times zip values) {
                val numbers = if (wanted is JsonArray) wanted.map { it.number } else listOf(wanted.number)
                for ((ours, theirs) in sampled(t) zip numbers) assertEquals("case $index at $t", theirs, ours, 1e-12)
            }
        }
    }

    @Test
    fun theLoopMovesAsHealthCoresDoes() {
        val cases = table("figure-playback-cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 50)
        for (case in cases) assertEquals(case.at("name").word, state(case.at("expected").jsonObject), state(case.at("state").jsonObject).on(event(case.at("event").jsonObject), case.at("segments").jsonPrimitive.int))
    }

    private fun JsonObject.count(key: String) = at(key).jsonPrimitive.int

    private fun state(json: JsonObject): FigurePlayback = when (val kind = json.at("kind").word) {
        "ready" -> FigurePlayback.Ready
        "playing" -> FigurePlayback.Playing(json.count("run"), json.count("segment"))
        "resting" -> FigurePlayback.Resting(json.count("run"))
        "paused" -> FigurePlayback.Paused(json.count("run"))
        "away" -> FigurePlayback.Away(json.count("run"))
        "showing" -> FigurePlayback.Showing(json.count("step"), json.count("run"))
        else -> error(kind)
    }

    private fun event(json: JsonObject): PlaybackEvent = when (val kind = json.at("kind").word) {
        "appeared" -> PlaybackEvent.Appeared(json.at("reduceMotion").jsonPrimitive.boolean)
        "left" -> PlaybackEvent.Left
        "finished" -> PlaybackEvent.Finished(json.count("run"), json.count("segment"))
        "rested" -> PlaybackEvent.Rested(json.count("run"))
        "pressed" -> PlaybackEvent.Pressed
        "tapped" -> PlaybackEvent.Tapped(json.count("step"), json.at("reduceMotion").jsonPrimitive.boolean)
        else -> error(kind)
    }
}
