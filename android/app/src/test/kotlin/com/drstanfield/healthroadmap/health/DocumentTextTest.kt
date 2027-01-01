package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.ShelfBlock
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC4. Android's own drawing of a document's words is health-core's, row for row. */
class DocumentTextTest {
    @Serializable
    private class Table(val inline: List<Inline>, val stacked: List<Stacked>)

    @Serializable
    private class Inline(val text: String, val runs: List<InlineRun>)

    @Serializable
    private class Stacked(val rows: List<List<String>>, val stacked: List<StackedRow>)

    private val table = Json { ignoreUnknownKeys = true }.decodeFromString<Table>(checkNotNull(javaClass.getResource("/document-text-cases.json")).readText())

    /** Pieces that look alike are one, as the table has them. */
    private fun joined(runs: List<InlineRun>) = runs.fold(emptyList<InlineRun>()) { all, run ->
        val last = all.lastOrNull()
        if (last?.copy(text = "") == run.copy(text = "")) all.dropLast(1) + run.copy(text = last.text + run.text) else all + run
    }

    @Test
    fun markedWordsAreStyledAsHealthCoreSays() {
        assertTrue(table.inline.isNotEmpty())
        for (row in table.inline) assertEquals(row.text, row.runs, joined(inlineRuns(row.text)))
    }

    @Test fun escapedStarsStayInsideItalicsUS14AC19() {
        val cases = checkNotNull(javaClass.getResource("/document-escapes.json")).readText()
        for (row in Json.decodeFromString<List<Inline>>(cases)) assertEquals(row.runs, joined(inlineRuns(row.text)))
    }

    @Test fun unclosedMarksSearchOncePerKindUS83AC4() {
        val text = "*a **b ***c _d __e ___f ~~g [h ".repeat(256)
        var searches = 0
        assertEquals(listOf(InlineRun(text)), inlineRuns(text, onSearch = { searches++ }))
        assertEquals(8, searches)
    }

    @Test
    fun aWideTableStacksAsHealthCoreSays() {
        assertTrue(table.stacked.isNotEmpty())
        for (row in table.stacked) assertEquals("${row.rows}", row.stacked, stackedRows(row.rows))
    }

    @Test
    fun anUnknownPartLeavesAllTheWords() {
        val known = ShelfBlock.Paragraph("a")
        fun document(blocks: List<ShelfBlock>?, content: String = "# All\n\nthe words") = ShelfDocument("d", "Letter", "Clinic Letter", content = content, blocks = blocks)
        assertEquals(listOf(known), document(listOf(known)).shown)
        for (blocks in listOf(null, listOf(known, ShelfBlock.Unknown("quote")))) assertEquals(listOf(ShelfBlock.Paragraph("# All\n\nthe words")), document(blocks).shown)
        assertEquals(emptyList<ShelfBlock>(), document(null, content = "").shown)
    }
}
