package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.ShelfBlock
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import kotlinx.serialization.Serializable

// health-core's `document-inline.ts`, held to `document-text-cases.json`.

@Serializable
data class InlineRun(val text: String, val bold: Boolean = false, val italic: Boolean = false, val code: Boolean = false, val strike: Boolean = false)

internal class InlinePattern(val tokens: Regex? = null) {
    private val link = tokens?.pattern ?: """\["""
    val start = Regex("""\\([!-/:-@\[-`{-~])|`([^`]+)`|(~~(?=\S)|(?<!\w)_{1,3}(?=[^\s_])|\*{1,3}(?=[^\s*]))|$link""")
}

private val INLINE = InlinePattern()
private val marked = Regex("""~~(?=\S)([\s\S]+?)(?<=\S)~~|(?<!\w)(_{1,3})(?=[^\s_])([\s\S]+?)(?<![\s_])\2(?!\w)|(\*{1,3})(?=[^\s*])([\s\S]+?)(?<![\s*\\])\4(?!\*)|\[([^\]]+)]\([^()\s]*\)""")

/** A link is its words alone: words from an uploaded file never open anything. */
internal fun inlineRuns(text: String, style: InlineRun = InlineRun(""), pattern: InlinePattern = INLINE, onSearch: (() -> Unit)? = null): List<InlineRun> = buildList {
    val skip = mutableMapOf<String, Int>()
    var at = 0
    var scan = 0
    fun plain(words: String) {
        if (words.isNotEmpty()) add(style.copy(text = words))
    }
    fun search(marker: String, start: Int): MatchResult? {
        if (marker.isEmpty() || start < (skip[marker] ?: 0)) return null
        onSearch?.invoke()
        marked.matchAt(text, start)?.let { return it }
        // A later opener needs the same closer. Link labels can only reach the next ].
        val end = if (marker == "[") text.indexOf(']', start) else -1
        skip[marker] = if (end < 0) text.length else end
        return null
    }
    while (scan < text.length) {
        val found = pattern.start.find(text, scan) ?: break
        val start = found.range.first
        val (escaped, code, opener) = found.destructured
        val marker = if (found.value == "[") "[" else opener
        val match = search(marker, start)
        val token = when {
            match != null -> match
            marker.isEmpty() -> found
            else -> pattern.tokens?.matchAt(text, start)
        }
        if (token == null) {
            scan = start + 1
            continue
        }
        scan = token.range.last + 1
        plain(text.substring(at, start))
        at = scan
        when {
            escaped.isNotEmpty() -> plain(escaped)
            code.isNotEmpty() -> add(style.copy(text = code, code = true))
            match == null -> plain(token.value)
            else -> {
                val (strike, low, lowWords, star, starWords, link) = match.destructured
                val marks = (low + star).length
                when {
                    link.isNotEmpty() -> addAll(inlineRuns(link, style, pattern, onSearch))
                    strike.isNotEmpty() -> addAll(inlineRuns(strike, style.copy(strike = true), pattern, onSearch))
                    else -> addAll(inlineRuns(lowWords + starWords, style.copy(bold = style.bold || marks > 1, italic = style.italic || marks != 2), pattern, onSearch))
                }
            }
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
