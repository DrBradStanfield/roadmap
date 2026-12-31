package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.valueOrNull
import com.drstanfield.healthroadmap.record.OpenRecord
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The pages of one record. Every answer is null when the engine cannot give it. */
class RecordReader(private val engine: EngineClient, private val record: OpenRecord) {
    suspend fun measure(row: MyDataRow): MeasureRead? = off {
        val screen = record.health.screen
        val drawn = screen.myData.rows.find { it.id == row.id } ?: row
        engine.history(record.text, row.metric, row.series, Instant.now(), record.choices).valueOrNull()?.let { history ->
            val pages = screen.myData.planRows?.tilePages?.get(row.id).orEmpty()
            MeasureRead(
                row = drawn,
                seen = record.seen,
                history = history,
                chart = ChartData.of(history),
                due = screen.myData.testDates?.get(row.metric).takeIf { row.series == null },
                tiles = pages.mapNotNull { key -> screen.plan.tiles.orEmpty().find { it.key == key } },
                guides = listOfNotNull(engine.aboutPage(row.metric), engine.guideLink("value", row.metric)),
            )
        }
    }

    suspend fun guideFor(card: QuestionCard): LibraryLink? = off { engine.guideLink("question", card.id) }

    suspend fun guide(link: LibraryLink): GuideRead? = off {
        val page = engine.libraryPage(link.id)
        val reading = engine.libraryReading(link.id)
        if (page == null || reading == null) null else GuideRead(page, reading)
    }

    private suspend fun <T> off(read: suspend () -> T): T = withContext(Dispatchers.Default) { read() }
}
