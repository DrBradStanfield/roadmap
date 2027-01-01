package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.bridge.MetricHistoryRow
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.MeasureRead
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.record.opened
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The value sheet over the real engine, store and file, in a folder of the test's own. */
internal class ValuesStage(name: String) {
    val stage = StoreStage(name)
    val disk get() = stage.disk
    val text: String get() = stage.record.readText()
    lateinit var store: RecordStore
    lateinit var model: ValuesModel

    fun open(record: String = StoreStage.sample, judge: ValueJudge? = null) {
        stage.folder.mkdirs()
        stage.record.writeText(record)
        store = stage.store()
        runBlocking { store.opened() }
        model = onMain { if (judge == null) ValuesModel(store) else ValuesModel(store, judge) }
        disk.recordsWritten = 0
    }

    fun page(metric: String): MeasureRead = runBlocking {
        val record = store.opened()
        checkNotNull(store.reader(record).measure(record.row(metric)))
    }

    private fun OpenRecord.row(metric: String): MyDataRow = health.screen.myData.rows.first { it.metric == metric }

    /** The tap on Remove for the value on `day`, as its page read it. */
    fun remove(metric: String, day: String) = page(metric).run { ValuesEvent.RemoveTapped(removals.getValue(history.rows.first { it.day == day && it.status == "active" }.id)) }

    /** A sheet to add a value, or to correct the one on `correcting`. */
    fun sheet(metric: String, correcting: String? = null) {
        val read = page(metric)
        val value: MetricHistoryRow? = correcting?.let { day -> read.history.rows.first { it.day == day && it.status == "active" } }
        sheet(Shown(read.row, value, read.seen))
    }

    /** A sheet over what a page showed, also before the record was erased. */
    fun sheet(shown: Shown) = send(ValuesEvent.Opened(shown, LocalDate.now()))

    /** What Add blood test lists for `text`, by the row each opens. */
    fun search(text: String): BloodTestSearch {
        if (onMain { model.state } is Values.Idle) send(ValuesEvent.SearchOpened)
        send(ValuesEvent.SearchTyped(text))
        return (onMain { model.state } as Values.Searching).search.found
    }

    fun pick(test: BloodTestFound) {
        onMain { model.pick(test) }
        rests()
    }

    /** The one the search shows by this name. */
    fun find(name: String, text: String = name) = pick(search(text).tests.first { it.name == name })
    fun addNew(name: String) = pick(BloodTestFound(null, checkNotNull(search(name).add), emptyList()))

    fun send(event: ValuesEvent) {
        onMain { model.send(event) }
        rests()
    }

    fun ask(event: EntryEvent) = send(ValuesEvent.Asked(event))
    fun type(text: String) = ask(ValueEvent.TextChanged(text))
    fun day(day: String) = ask(ValueEvent.DayPicked(LocalDate.parse(day)))
    fun save() = ask(EntryEvent.Continued(shown.turn.revision))

    /** Waits until the engine and the disk have both answered. */
    fun rests() = waitUntil("rest") {
        when (val now = model.state) {
            is Values.Idle, is Values.Moved -> true
            is Values.Removing -> true
            is Values.Moving -> now.view !is MoveView.Reading && now.flow !is MoveFlow.Saving
            is Values.Changing -> false
            is Values.Searching -> now.search.turn.entry is Entry.Judged
            is Values.Open -> now.sheet.turn.entry !is Entry.Waiting && !now.sheet.turn.busy
        }
    }

    val shown: ValueSheet get() = onMain { (model.state as Values.Open).sheet }
    val isClosed: Boolean get() = onMain { model.state is Values.Idle }
    val isAsking: Boolean get() = onMain { (model.state as? Values.Open)?.sheet?.turn?.entry is Entry.Occupied }

    /** What the sheet says in red. */
    val words: String? get() = (shown.turn.entry as? Entry.Judged)?.run { words ?: answer?.message }

    /** Another phone erased the record. This one finds it as it next saves. */
    fun eraseElsewhere() = changeElsewhere { record -> changed(record, "meta") { JsonObject(it.jsonObject + ("eraseEpoch" to JsonPrimitive(1))) } }

    /** The save that finds the erase closes whatever was open over the old record, with nothing left to say. */
    fun isDropped() = waitUntil("the old record's sheet goes") { (model.state as? Values.Idle)?.words == null && model.state is Values.Idle }

    fun changeElsewhere(change: (String) -> String) {
        disk.otherWriter = {
            disk.otherWriter = {}
            stage.record.writeText(change(text))
        }
    }
}

/** One stored row of a test. */
internal class Stored(private val row: JsonObject) {
    private fun word(key: String) = row[key]?.jsonPrimitive?.contentOrNull
    val id = word("id")
    val value = row.getValue("value").jsonPrimitive.double
    val status = word("status")
    val corrects = word("correctsId")
    val unit = word("unit")
    val day = checkNotNull(word("recordedAt")).take(10)
}

internal fun stored(record: String, test: String): List<Stored> = Json.parseToJsonElement(record).jsonObject.let { file ->
    listOf("measurements" to "metricType", "labValues" to "metricName").flatMap { (list, name) ->
        file.getValue(list).jsonArray.map { it.jsonObject }.filter { it.getValue(name).jsonPrimitive.content == test }
    }.map(::Stored)
}
