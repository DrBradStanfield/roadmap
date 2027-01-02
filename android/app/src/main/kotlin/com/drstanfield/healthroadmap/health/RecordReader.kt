package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.LibraryBlock
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryPage
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.bridge.LibraryReadingItem
import com.drstanfield.healthroadmap.bridge.LibraryReadingPiece
import com.drstanfield.healthroadmap.bridge.LibraryReadingSection
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.RemoveValueAnswer
import com.drstanfield.healthroadmap.bridge.ScreeningView
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.ui.Dates
import com.drstanfield.healthroadmap.values.BLOOD_PRESSURE
import java.time.Instant
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** The pages of one record. Every answer is null when the engine cannot give it. */
class RecordReader(private val engine: EngineClient, private val record: OpenRecord) {
    suspend fun details(row: MyDataRow): MeasureDetails = off {
        val screen = record.health.screen
        val pages = screen.myData.planRows?.tilePages?.get(row.id).orEmpty()
        MeasureDetails(
            record.seen,
            screen.myData.testDates?.get(row.metric).takeIf { row.series == null },
            pages.mapNotNull { key -> screen.plan.tiles.orEmpty().find { it.key == key } },
            listOfNotNull(engine.aboutPage(row.metric), engine.guideLink("value", row.metric)),
        )
    }

    suspend fun measure(row: MyDataRow): MeasureRead? = measure(row, details(row))

    suspend fun measure(row: MyDataRow, details: MeasureDetails): MeasureRead? = off {
        val screen = record.health.screen
        val drawn = screen.myData.rows.find { it.id == row.id } ?: row
        engine.history(record.text, row.metric, row.series, Instant.now(), record.choices).valueOrNull()?.let { history ->
            MeasureRead(
                row = drawn,
                seen = record.seen,
                history = history,
                chart = ChartData.of(history),
                due = details.due,
                tiles = details.tiles,
                guides = details.guides,
                removals = removals(drawn, history),
                movable = engine.moveTest(record.text, record.seen) { put("kind", "eligible") }.valueOrNull() as? MoveTestAnswer.Eligible,
            )
        }
    }

    /** The engine says which values can go. With no such door none can. */
    private suspend fun removals(row: MyDataRow, history: MetricHistory): Map<String, Removal> {
        val dates = Dates(Locale.getDefault())
        val offer = engine.removeValue(record.text) {
            put("kind", "offer")
            put("choicesJson", Json.encodeToString(record.choices))
            put("metric", row.metric)
            row.series?.let { put("series", it) }
            putJsonObject("dates") { history.rows.forEach { put(it.day, dates.day(it.day)) } }
        }.valueOrNull()
        return (offer as? RemoveValueAnswer.Offer)?.values.orEmpty().associate { it.rowId to Removal(row.id, it, offer as RemoveValueAnswer.Offer, record.seen) }
    }

    /** The rows of the blood pressure that holds `id`, as a replacement must name them. */
    suspend fun pressureWith(id: String): List<String>? =
        engine.history(record.text, BLOOD_PRESSURE, null, Instant.now(), record.choices).valueOrNull()?.rows
            ?.find { !it.struck && id in it.pairIds.orEmpty() }?.pairIds

    suspend fun guideFor(card: QuestionCard): LibraryLink? = off { engine.guideLink("question", card.id) }

    /** `view` replaces the page's own, which is not written for one person's age or sex. */
    suspend fun guide(link: LibraryLink, view: ScreeningView? = null): GuideRead? = off {
        val page = engine.libraryPage(link.id)
        val reading = engine.libraryReading(link.id) ?: page?.plain()
        if (page == null || reading == null) return@off null
        val figures = reading.sections.mapNotNull { it.figure }.distinct().mapNotNull { key -> figure(key)?.let { key to it } }
        GuideRead(page, view?.let(reading::with) ?: reading, figures.toMap())
    }

    suspend fun figure(key: LibraryFigureKey): Figure? = off { engine.libraryFigure(key.value)?.let(Figure::of) }

    private suspend fun <T> off(read: suspend () -> T): T = withContext(Dispatchers.Default) { read() }
}

/** The page's own words, when how to lay them out cannot be read. */
private fun LibraryPage.plain() = LibraryReading(sections.map { section -> LibraryReadingSection(section.heading, section.blocks.mapNotNull { it.piece() }) })

/** Null for a kind this app does not know. */
fun LibraryBlock.piece(): LibraryReadingPiece? = when (this) {
    is LibraryBlock.Paragraph -> LibraryReadingPiece.Paragraph(text)
    is LibraryBlock.Bullets -> LibraryReadingPiece.List(ordered = false, items = items.map { LibraryReadingItem(text = it) })
    is LibraryBlock.Steps -> LibraryReadingPiece.List(ordered = true, items = items.map { LibraryReadingItem(text = it) })
    is LibraryBlock.View -> LibraryReadingPiece.View(label, paragraphs)
    is LibraryBlock.Note -> LibraryReadingPiece.Note(text)
    is LibraryBlock.Unknown -> null
}

private fun LibraryReading.with(view: ScreeningView) = copy(
    sections = sections.map { section ->
        section.copy(pieces = section.pieces.map { if (it is LibraryReadingPiece.View) LibraryReadingPiece.View(view.label, view.paragraphs) else it })
    },
)
