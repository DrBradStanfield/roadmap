package com.drstanfield.healthroadmap.health

import android.content.res.AssetManager
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.valueOrNull
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** One record and the engine that reads it. Every answer is null when the engine cannot give it. */
class RecordReader private constructor(private val host: EngineHost, private val record: String) : AutoCloseable by host {
    private val engine = EngineClient(host, "android")

    suspend fun health(): Health? = off { engine.screen(record, Instant.now()).valueOrNull()?.let(::healthOf) }

    suspend fun measure(row: MyDataRow, screen: ScreenAnswer): MeasureRead? = off {
        engine.history(record, row.metric, row.series, Instant.now()).valueOrNull()?.let { history ->
            val pages = screen.myData.planRows?.tilePages?.get(row.id).orEmpty()
            MeasureRead(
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

    companion object {
        suspend fun open(assets: AssetManager, record: String): RecordReader = RecordReader(EngineHost.open(assets), record)
    }
}
