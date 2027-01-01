package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.ShelfBlock
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import kotlinx.serialization.Serializable

// health-core's `document-inline.ts`, held to `document-text-cases.json`.

@Serializable
data class InlineRun(val text: String, val bold: Boolean = false, val italic: Boolean = false, val code: Boolean = false, val strike: Boolean = false)

internal fun inlinePattern(link: String) = Regex("""\\([!-/:-@\[-`{-~])|`([^`]+)`|~~(?=\S)([\s\S]+?)(?<=\S)~~|(?<!\w)(_{1,3})(?=[^\s_])([\s\S]+?)(?<![\s_])\4(?!\w)|(\*{1,3})(?=[^\s*])([\s\S]+?)(?<![\s*])\6(?!\*)|$link""")

private val INLINE = inlinePattern("""\[([^\]]+)]\([^()\s]*\)""")

/** A link is its words alone: words from an uploaded file never open anything. */
fun inlineRuns(text: String, style: InlineRun = InlineRun(""), pattern: Regex = INLINE): List<InlineRun> = buildList {
    var at = 0
    fun plain(words: String) {
        if (words.isNotEmpty()) add(style.copy(text = words))
    }
    for (match in pattern.findAll(text)) {
        plain(text.substring(at, match.range.first))
        at = match.range.last + 1
        val (escaped, code, strike, low, lowWords, star, starWords, link) = match.destructured
        when {
            escaped.isNotEmpty() -> plain(escaped)
            code.isNotEmpty() -> add(style.copy(text = code, code = true))
            link.isNotEmpty() && pattern !== INLINE -> plain(link)
            link.isNotEmpty() -> addAll(inlineRuns(link, style))
            strike.isNotEmpty() -> addAll(inlineRuns(strike, style.copy(strike = true), pattern))
            else -> (low + star).length.let { marks -> addAll(inlineRuns(lowWords + starWords, style.copy(bold = style.bold || marks > 1, italic = style.italic || marks != 2), pattern)) }
        }
    }
    plain(text.substring(at))
}

@Serializable
data class StackedRow(val name: String, val rest: String)

/** A table too wide for its page: each row under its first cell, every other cell after its column's name. */
fun stackedRows(table: List<List<String>>): List<StackedRow> {
    val header = table.firstOrNull().orEmpty()
    return table.drop(1).map { row ->
        StackedRow(row.firstOrNull().orEmpty(), row.drop(1).mapIndexed { index, cell -> listOfNotNull(header.getOrNull(index + 1)?.ifEmpty { null }, cell).joinToString(" ") }.joinToString(" · "))
    }
}

/** What the page shows. All the words stand as one piece when a part of them is a kind this app does not know. */
val ShelfDocument.shown: List<ShelfBlock>
    get() = blocks?.takeUnless { all -> all.any { it is ShelfBlock.Unknown } } ?: listOf(ShelfBlock.Paragraph(content)).filter { content.isNotBlank() }
