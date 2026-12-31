package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** US-83 AC4: the app draws the layout it is given, and nothing at all when it cannot read it. */
class HealthLinesTest {
    private fun health(layout: String?): Health? = healthOf(Json { ignoreUnknownKeys = true }.decodeFromString<ScreenAnswer>(answer(layout)))
    private fun drawn(topics: String): List<Line> = checkNotNull(health(layout(topics))).lines.filter { it.topic != null }
    private fun keys(topics: String) = drawn(topics).map { it.key }

    @Test
    fun anAnswerWithoutAReadableLayoutDrawsNothing() {
        assertNull(health(null))
        assertThrows(SerializationException::class.java) { health("""{"topics":"none"}""") }
    }

    @Test
    fun aLineThatNamesWhatTheAnswerLacksDrawsNothing() {
        for (line in listOf(row("height"), """{"kind":"derived","id":"whtr","opens":"weight"}""", """{"kind":"suggestion","id":"gone"}""", """{"kind":"stopped","id":"gone","day":"","action":""}""")) {
            assertNull(line, health(layout(topic("weight", line))))
        }
        assertNull(health(layout(topic("gone", row("weight")))))
    }

    @Test
    fun oneGroupIsOneCardInTheLayoutsOrder() {
        val lines = drawn("""{"id":"weight","groups":[{"heading":"Example","badge":"Next step","category":"Nutrition","lines":[${row("waist")},${row("weight")}],"foot":"Under"},{"lines":[${row("weight2")}]}]}""")
        assertEquals(listOf("weight.heading", "weight.value.waist", "weight.value.weight", "weight.note.under.0", "weight.value.weight2", "weight.foot"), lines.map { it.key })
        assertEquals(listOf(Part.BARE, Part.TOP, Part.BOTTOM, Part.BARE, Part.WHOLE, Part.BARE), lines.map { it.part })
        assertEquals(listOf(null, "Example", null, null, null, null), lines.map { it.label })
        assertEquals(listOf(null, "Next step", null, null, null, null), lines.map { it.badge })
        assertEquals(listOf(null, "Nutrition", null, null, null, null), lines.map { it.category })
    }

    @Test
    fun aKindThisBuildDoesNotKnowIsSkippedAndAnEmptyCardOrTopicIsLeftOut() {
        val later = """{"kind":"later","shape":[1]}"""
        val live = """{"kind":"slot","id":"liveMetrics"}"""
        assertEquals(listOf("weight.heading", "weight.value.weight", "weight.foot"), keys(topic("weight", "$later,${row("weight")}")))
        assertEquals(emptyList<String>(), keys("""{"id":"sleep","groups":[{"lines":[$live],"foot":"Under"}]}"""))
    }

    private companion object {
        fun row(id: String) = """{"kind":"row","id":"$id"}"""
        fun topic(id: String, lines: String) = """{"id":"$id","groups":[{"lines":[$lines]}]}"""
        fun layout(topics: String) = """{"topics":[$topics],"shortcuts":[],"disclaimer":"Example"}"""
        fun data(metric: String) = """{"metric":"$metric","label":"$metric","unit":""}"""
        fun answer(layout: String?) = """{"plan":{},"myData":{"unitSystem":"si","profile":{"heightUnit":"cm"},
            "vitals":[${data("weight")},${data("waist")},${data("weight2")}],"bloodTests":[],"psa":${data("psa")},"medications":[],"screenings":[],
            "months":{"past":[],"future":[]},"supplements":{"active":[],"stopped":[],"choices":[],"units":[]},
            "topicLabels":[{"topic":"weight","title":"Weight","shortcut":"Weight"},{"topic":"sleep","title":"Sleep","shortcut":"Sleep"}]}
            ${layout?.let { ""","layout":$it""" }.orEmpty()}}"""
    }
}
