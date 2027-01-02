package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.engine.ResolvedWords
import com.drstanfield.healthroadmap.onboarding.ALCOHOL_ANSWERS
import com.drstanfield.healthroadmap.values.SYSTEMS
import com.drstanfield.healthroadmap.values.hasOwnUnit
import com.drstanfield.healthroadmap.values.isPressure
import java.io.File
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Each rule and word Kotlin holds, against health-core's own table or source. */
class SharedRulesTest {
    private val labels = ResolvedWords(fixture("phone-words.json"))
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private class Trends(val cases: List<Trend>)

    @Serializable
    private class Trend(val points: List<Double>, val low: Double, val high: Double)

    @Serializable
    private class Source(val url: String, val link: Boolean)

    private fun fixture(name: String) = checkNotNull(javaClass.getResource("/$name")).readText()

    /** An iPhone file, with each shared word it asks for in place of the key. */
    private fun iPhone(name: String): String {
        val words = json.parseToJsonElement(fixture("phone-words.json")).jsonObject
        return Regex("""\b(?:phoneWords|words)\.(\w+)\.(\w+)""").replace(File("../../ios/HealthRoadmap/$name").readText()) {
            val (group, key) = it.destructured
            words.getValue(group).jsonObject.getValue(key).toString()
        }
    }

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
    fun theWordsForAnErasedChatSuggestionAreTheIPhones() =
        assertTrue(iPhone("MyData/RecordStore+Chat.swift").contains("\"${SharedWords.CHAT_ERASED}\""))

    @Test
    fun theWordsForARecordThatChangedAreTheEngines() = assertTrue(File("../../ios/engine/blood-pressure.ts").readText().contains("CHANGED = '${SharedWords.CHANGED}'"))

    @Test
    fun theWordsForARecordThatWillNotOpenAreTheIPhones() {
        val phone = iPhone("MyData/RecordFile.swift")
        assertTrue(phone.contains("refused ? \"${SharedWords.NOT_OPENED}\" : \"${SharedWords.DID_NOT_LOAD}\""))
        assertTrue(phone.contains("\"${SharedWords.NOT_OPENED_DETAIL} \\(reason)\""))
        assertTrue(phone.replace(" \\(reason)", "").contains("\"${SharedWords.DID_NOT_LOAD_DETAIL}\""))
    }

    @Test
    fun theWordsForASaveThatWasNotConfirmedAreHealthCores() = assertTrue(source("entry-words.ts").contains("notConfirmed: '${SharedWords.NOT_CONFIRMED}'"))

    @Test
    fun theWordsOfTheWelcomeAndAboutYouAreTheIPhones() {
        fun phone(name: String) = iPhone(name)
        val welcome = phone("App/WelcomeView.swift")
        val story = QuestionWords.read(fixture("shared-constants.json")).welcomeWords
        assertTrue(welcome.contains("Text(\"${story.title}\")"))
        assertTrue(welcome.contains("Button(\"${story.start}\")"))
        assertTrue(phone("App/EducationNote.swift").contains("static let text = \"${story.education}\""))
        assertTrue(phone("Onboarding/OnboardingFlow.swift").contains("couldNotSave = \"${SharedWords.NOT_SAVED}\""))
        assertTrue(phone("MyData/SectionTitle.swift").contains("Self(title: \"${SharedWords.ABOUT_YOU}\""))
        val details = phone("MyData/MyDataView+Settings.swift")
        for (words in listOf(SharedWords.BIRTH_YEAR, SharedWords.BIRTH_MONTH)) assertTrue(words, details.contains("Picker(\"$words\""))
        assertTrue(details.contains("Text(\"${SharedWords.NOT_SET}\")"))
        assertTrue(details.contains("Picker(\"${SharedWords.ALCOHOL}\""))
        val units = labels.phoneWord("common.units")
        assertTrue(details.contains("LabeledContent(\"$units\")"))
        for ((system, name) in SYSTEMS) assertTrue(name, details.contains("Text(\"$name\").tag(\"$system\")"))
        assertTrue(source("health-layout.ts").contains("in ${SharedWords.ABOUT_YOU}, and your cards"))
    }

    @Test
    fun theWordsOfATestsPageAreTheIPhones() {
        fun phone(vararg names: String) = names.joinToString("\n") { iPhone("MyData/$it.swift") }
        val page = phone("MetricDetailView", "HistoryRow", "ValueRow", "SheetSave")
        val words = ValueWords.run { listOf(labels.phoneWord("common.add"), ADD_SPOKEN, ADD_DATA, NO_DATA, ADD_FIRST, labels.phoneWord("entry.unit"), METRIC, US, HOW_TO_CORRECT, HOW_TO_REMOVE, MISTAKE, NOT_USED, IN_USE, CORRECTED, NOT_SAVED) }
        for (word in words) assertTrue(word, page.contains("\"$word\""))
        assertTrue(iPhone("App/MessageAlert.swift").contains("Button(\"${ValueWords.OK}\""))
    }

    @Test
    fun theTwoTestsWithRulesOfTheirOwnAreHealthCores() {
        fun row(metric: String) = json.decodeFromString<MyDataRow>("""{"metric":"$metric","label":"","unit":""}""")
        val pressure = source("record-pressure-history.ts").substringAfter("BLOOD_PRESSURE = '").substringBefore("'")
        assertEquals(listOf(true, false), listOf(pressure, "weight").map { row(it).isPressure })
        assertFalse("a lab's own test under that name takes one number", row(pressure).copy(series = "lab").isPressure)
        val lpa = source("record-rows.ts").substringAfter("(metric === '").substringBefore("' ? LPA_UNITS")
        assertEquals(listOf(true, false), listOf(lpa, "weight").map { row(it).hasOwnUnit })
    }

    /** The Swift's own literals, light and dark. */
    @Test
    fun theTrendAndChartColoursAreTheIPhones() {
        val swift = iPhone("MyData/MetricChart.swift")
        fun drawn(key: String) = Regex("Color\\(light: 0x(\\w{6}), dark: 0x(\\w{6})\\)").findAll(swift.lines().first { key in it }).map { it.groupValues.drop(1).map { hex -> "#$hex" } }.toList()
        val tints = RowTints.read(fixture("shared-constants.json"))
        fun row(metric: String, series: String? = null) = json.decodeFromString<MyDataRow>("""{"metric":"$metric","label":"","unit":""}""").copy(series = series)
        fun both(tint: (Boolean) -> String?) = listOf(false, true).map(tint)
        for (metric in listOf("weight", "waist", "hba1c", "ldl", "apob", "total_cholesterol", "hdl", "triglycerides", "creatinine", "lpa", "psa")) {
            assertEquals(metric, drawn("\"$metric\": [").single(), both { tints.of(row(metric), it) })
            assertEquals(metric, drawn("\"$metric\": [").single(), both { tints.line(row(metric), it) })
        }
        assertEquals(drawn("MyData.bloodPressure: ["), listOf(both { tints.line(row("blood_pressure"), it) }, both { tints.diastolic(it) }))
        assertEquals("a lab's own trend", drawn("\"psa\": [").single(), both { tints.of(row("creatinine", "lab"), it) })
        assertEquals("a lab's own chart is the accent", listOf(null, null), both { tints.line(row("ferritin", "lab"), it) })
        assertEquals(drawn("static let markerColor").single(), tints.markerTint.run { listOf(light, dark) })
    }

    @Test
    fun theAlcoholAnswersAreHealthCores() {
        val answers = source("profile-codes.ts").substringAfter("ALCOHOL_ANSWERS = [").substringBefore("]")
        assertEquals(ALCOHOL_ANSWERS, answers.split(", ").map { it.trim('\'') }.toSet())
    }

    @Serializable
    private class Births(val latestBirthMonth: List<Latest>)

    @Serializable
    private class Latest(val now: String, val year: Long, val month: Int)

    @Test
    fun theLatestBirthMonthIsHealthCores() {
        val cases = json.decodeFromString<Births>(fixture("shared-constants.json")).latestBirthMonth
        assertTrue(cases.isNotEmpty())
        for (case in cases) assertEquals("${case.year} at ${case.now}", case.month, latestBirthMonth(case.year, Instant.parse(case.now)))
    }
}
