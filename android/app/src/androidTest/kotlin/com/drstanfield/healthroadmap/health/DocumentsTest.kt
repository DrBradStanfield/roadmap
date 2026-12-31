package com.drstanfield.healthroadmap.health

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.bridge.ShelfBlock
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

private const val LETTER = "# Clinic letter\n\nDear Doctor,\nThank you for seeing **this person**. See [the clinic](https://example.test/x).\n\n## Plan\n\n1. Continue the current dose\n2) Recheck in 3 months\n\n" +
    "- Fasting sample\n- Repeat in *12 months*\n\n| Test | Result |\n|---|---|\n| LDL cholesterol | 2.4 mmol/L |\n\n##### Small print"
private const val WIDE = "| Test | Result | Range | Comment from the laboratory that wrote this report |\n|---|---|---|---|\n| LDL cholesterol | 2.4 mmol/L | <3.0 | Fasting sample, taken early in the morning |\n| HDL cholesterol | 1.3 mmol/L | >1.0 | |"

/** US-83 AC4. The uploaded documents at the foot of My health, and the page of each. The words are invented. */
class DocumentsTest {
    @get:Rule
    val stage = createAndroidComposeRule<MainActivity>()

    private val sample = appText("sample-record.json")
    private val record = withDocuments(
        sample,
        Upload("letter", "Clinic letter", "clinic_letter", "2026-02-03", LETTER, "letter from the clinic, 3 February.pdf"),
        Upload("undated", "Undated note", "other", null, "Words with no date."),
        Upload("scan", "Chest X-ray", "scan_result", "2026-05-01", "No fracture seen."),
        Upload("wide", "A report whose title is long enough that it takes more than one line of the page", "pathology_report", "2025-11-20", WIDE),
        Upload("header", "One row", "other", "2024-01-01", "| Patient seen at the outpatient clinic on the second floor | By the locum doctor | Follow-up booked for next year |"),
        Upload("long", "Discharge summary", "discharge_summary", "2023-07-08", List(400) { "## Day $it\n\nParagraph $it of a stay that went on for a long time." }.joinToString("\n\n")),
        Upload("blank", "", "other", "2022-01-01", ""),
    )

    private fun health(record: String) = runBlocking { openSample(record).use { checkNotNull(it.health()) } }
    private val health by lazy { health(record) }
    private fun document(id: String) = checkNotNull(health.screen.myData.documents).run { scans + others }.single { it.id == id }
    private fun open(document: ShelfDocument, dark: Boolean = false, fontScale: Float = 1f) = stage.show(HealthState.Shown(health, listOf(Page.Document(document))), dark, fontScale)
    private fun count(what: SemanticsMatcher) = stage.onAllNodes(what).fetchSemanticsNodes().size
    private fun reads(words: String) = stage.onNodeWithText(words).performScrollTo().assertIsDisplayed()

    @Test
    fun theScansThenTheDocumentsStandAfterEveryTopic() {
        stage.show(HealthState.Shown(health))
        val texts = stage.textOf(health).map { it.replace(' ', ' ') }
        val shelf = listOf(
            "Scan results", "Chest X-ray", "May 1, 2026",
            "Documents", "Clinic letter", "Clinic Letter · Feb 3, 2026", document("wide").title, "Pathology Report · Nov 20, 2025", "One row", "Document · Jan 1, 2024",
            "Discharge summary", "Discharge Summary · Jul 8, 2023", "", "Document · Jan 1, 2022", "Undated note", "Document · Date unknown",
        )
        val at = texts.indexOf("Scan results")
        assertEquals(shelf, texts.subList(at, at + shelf.size))
        assertEquals("the disclaimer closes the page", health.lines.indexOfLast { it.content is Content.Document } + 1, health.lines.indexOfFirst { it.content is Content.Note && it.key.endsWith("disclaimer") })
        assertTrue(health.lines.indexOfLast { it.topic != null } < health.lines.indexOfFirst { it.content is Content.Shelf })
    }

    @Test
    fun withNoDocumentsThereIsNoHeading() {
        for (record in listOf(sample, empty(sample), withDocuments(sample))) assertTrue(health(record).lines.none { it.content is Content.Shelf || it.content is Content.Document })
        val scansOnly = health(withDocuments(sample, Upload("scan", "Chest X-ray", "scan_result", "2026-05-01", "")))
        assertEquals(listOf(true), scansOnly.lines.mapNotNull { (it.content as? Content.Shelf)?.scans })
    }

    @Test
    fun aRowOpensItsPageAndEveryWordIsThere() {
        val state = stage.show(HealthState.Shown(health))
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(hasText("Clinic letter"))
        stage.onNodeWithText("Clinic letter").performClick()
        stage.waitForIdle()
        assertEquals(listOf(Page.Document(document("letter"))), state().pages)
        for (words in listOf("Clinic Letter", "Clinic letter", "Feb 3, 2026", "letter from the clinic, 3 February.pdf")) stage.onNodeWithText(words).assertIsDisplayed()
        for (words in listOf("Dear Doctor,\nThank you for seeing this person. See the clinic.", "Plan", "1.", "Continue the current dose", "2)", "Recheck in 3 months", "Fasting sample", "Repeat in 12 months", "Test", "Result", "LDL cholesterol", "2.4 mmol/L", "Small print")) reads(words)
        val taps = stage.onAllNodes(hasClickAction()).fetchSemanticsNodes().map { it.config.getOrElse(SemanticsProperties.ContentDescription) { listOf("words") } }
        assertEquals("nothing opens but the way back", listOf(listOf("Back")), taps)
    }

    @Test
    fun aTableThatDoesNotFitStacksAndLosesNothing() {
        open(document("wide"))
        reads("LDL cholesterol")
        reads("Result 2.4 mmol/L · Range <3.0 · Comment from the laboratory that wrote this report Fasting sample, taken early in the morning")
        assertEquals(0, count(hasText("2.4 mmol/L")))
        open(document("header"))
        reads("Patient seen at the outpatient clinic on the second floor")
        reads("By the locum doctor · Follow-up booked for next year")
    }

    @Test
    fun aPartThisAppDoesNotKnowLeavesAllTheWords() {
        val known = document("letter")
        open(known.copy(blocks = checkNotNull(known.blocks) + ShelfBlock.Unknown("hologram")))
        reads(LETTER.replace("**this person**", "this person").replace("[the clinic](https://example.test/x)", "the clinic").replace("*12 months*", "12 months"))
        open(known.copy(blocks = emptyList()))
        stage.onNodeWithText("letter from the clinic, 3 February.pdf").assertIsDisplayed()
    }

    @Test
    fun oddPagesAreWholeInTheDarkAtTwiceTheSize() {
        for (dark in listOf(false, true)) for (scale in listOf(1f, 2f)) {
            stage.show(HealthState.Shown(health), dark, scale)
            for (line in health.lines.filter { it.content is Content.Document || it.content is Content.Shelf }) {
                stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(androidx.compose.ui.test.hasTestTag(line.key))
                stage.assertNothingIsCut()
            }
            for (id in listOf("letter", "undated", "scan", "wide", "header", "blank")) {
                open(document(id), dark, scale)
                stage.assertNothingIsCut()
            }
        }
        open(document("undated"))
        stage.onNodeWithText("Date unknown").assertIsDisplayed()
        reads("Words with no date.")
    }

    @Test
    fun aLongDocumentReadsToItsEnd() {
        open(document("long"))
        reads("Paragraph 399 of a stay that went on for a long time.")
        val headings = stage.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)).fetchSemanticsNodes().size
        assertEquals("the bar's title, the document's and each day's", 402, headings)
        assertTrue(count(SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollBy)) > 0)
    }
}
