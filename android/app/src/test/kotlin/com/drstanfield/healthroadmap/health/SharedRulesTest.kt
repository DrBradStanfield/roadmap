package com.drstanfield.healthroadmap.health

import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Each rule and word Kotlin holds, against health-core's own table or source. */
class SharedRulesTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private class Trends(val cases: List<Trend>)

    @Serializable
    private class Trend(val points: List<Double>, val low: Double, val high: Double)

    @Serializable
    private class Source(val url: String, val link: Boolean)

    private fun fixture(name: String) = checkNotNull(javaClass.getResource("/$name")).readText()

    private fun source(name: String) = File("../../packages/health-core/src/$name").readText()

    @Test
    fun aTrendSpansWhatHealthCoreSays() {
        for (case in json.decodeFromString<Trends>(fixture("trend-range-cases.json")).cases) {
            val range = TrendRange.of(case.points)
            assertEquals("${case.points}", case.low, range.low, 1e-9)
            assertEquals("${case.points}", case.high, range.high, 1e-9)
        }
    }

    @Test
    fun onlyTheAddressesHealthCoreTrustsAreLinks() {
        for (case in json.decodeFromString<List<Source>>(fixture("library-source-link-cases.json"))) assertEquals(case.url, case.link, isSourceLink(case.url))
    }

    @Test
    fun theWordsAreHealthCores() {
        val cards = source("plan-card-words.ts")
        assertTrue(cards.contains("WHY_THIS_SUGGESTION = '${SharedWords.WHY}'"))
        assertTrue(cards.contains("SOURCES_ONLY = '${SharedWords.SOURCES}'"))
        assertTrue(source("library/labels.ts").contains("back: '${SharedWords.BACK}'"))
        assertTrue(source("report-labels.ts").contains("previous: '${SharedWords.PREVIOUS}'"))
    }

    @Test
    fun theWordsForARecordThatWillNotOpenAreTheIPhones() {
        val phone = File("../../ios/HealthRoadmap/MyData/RecordFile.swift").readText()
        assertTrue(phone.contains("refused ? \"${SharedWords.NOT_OPENED}\" : \"${SharedWords.DID_NOT_LOAD}\""))
        assertTrue(phone.contains("\"${SharedWords.NOT_OPENED_DETAIL} \\(reason)\""))
        assertTrue(phone.replace(" \\(reason)", "").contains("\"${SharedWords.DID_NOT_LOAD_DETAIL}\""))
    }
}
