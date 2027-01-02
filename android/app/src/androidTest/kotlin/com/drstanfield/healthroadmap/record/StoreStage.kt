package com.drstanfield.healthroadmap.record

import android.system.ErrnoException
import android.system.OsConstants
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import java.io.Closeable
import java.io.File
import java.io.FileDescriptor
import java.io.IOException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A folder of the test's own, and stores that share one engine over it. */
internal class StoreStage(name: String) {
    private val root = File(instrumentation.targetContext.noBackupFilesDir, name)
    val folder = File(root, "Record")
    val record = File(folder, "health-roadmap.json")
    val disk = CountingDisk()

    init {
        clear()
        folder.mkdirs()
    }

    fun clear() = root.deleteRecursively()

    fun store() = RecordStore(RecordFile(folder, disk)) { engine }

    companion object {
        val engine: EngineHost by lazy { runBlocking { EngineHost.open(instrumentation.targetContext.assets) } }
        val sample get() = appText("sample-record.json")
    }
}

/** The phone's disk, which counts what lands on the record and can be told to fail. */
internal class CountingDisk : Disk by PhoneDisk {
    var failAfterRename = false
    var failAfterInboxRename = false
    var recordsWritten = 0
    /** No room for a record. The small files beside it still fit. */
    var isFull = false
    var folderSyncFails = false
    var folderSyncs = 0
    var choicesFail = false
    var markFails = false
    var historyFails = false
    var chatFails = false
    var tokensFail = false

    /** Neither kept nor removed. */
    var attemptFails = false

    /** RecordFile answers for its own failures, so this makes one escape it, once a record is in place. */
    var throwsAfterRecord = false

    /** Another writer, just before a save takes the file's lock. */
    var otherWriter: () -> Unit = {}
    var readFails = false

    override fun rename(from: File, to: File) {
        if (historyFails && to.name == "sync-history") throw IOException()
        if (chatFails && to.name == "chat-history.json") throw IOException()
        PhoneDisk.rename(from, to)
        if (failAfterInboxRename && to.name == "inbox.json") folderSyncFails = true
        if (to.name == "health-roadmap.json") {
            recordsWritten++
            if (failAfterRename) folderSyncFails = true
        }
    }

    override fun create(file: File): FileDescriptor = if (isFull && file.name == ".health-roadmap.json.tmp") throw ErrnoException("open", OsConstants.ENOSPC)
        else if (markFails && file.name == ".first-run.tmp") throw ErrnoException("open", OsConstants.EIO)
        else if (tokensFail && file.name == ".sync-tokens.tmp" || attemptFails && file.name == ".sync-attempt.tmp") throw ErrnoException("open", OsConstants.EIO)
        else if (choicesFail && file.name == ".unit-choices.json.tmp") throw ErrnoException("open", OsConstants.EIO) else PhoneDisk.create(file)

    override fun remove(file: File) = if (attemptFails && file.name == "sync-attempt") throw ErrnoException("remove", OsConstants.EIO) else PhoneDisk.remove(file)

    override fun lock(file: File): Closeable {
        otherWriter()
        val held = PhoneDisk.lock(file)
        val before = recordsWritten
        return Closeable {
            held.close()
            if (throwsAfterRecord && recordsWritten > before) throw IOException("after the record")
        }
    }

    override fun isFull(error: Exception): Boolean = if (throwsAfterRecord) throw IllegalStateException("escapes") else PhoneDisk.isFull(error)

    override fun openFolder(folder: File): FileDescriptor = if (folderSyncFails) throw ErrnoException("open", OsConstants.EIO) else PhoneDisk.openFolder(folder).also { folderSyncs++ }

    @Volatile var mainRead = false
    override fun read(file: File): ByteArray? {
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) mainRead = true
        return if (readFails) throw ErrnoException("read", OsConstants.EIO) else PhoneDisk.read(file)
    }
}

/** Where the store comes to rest. */
internal suspend fun RecordStore.settled(): StoreState = withTimeout(60_000) { state.first { it != StoreState.Opening && it !is StoreState.Saving } }

internal suspend fun RecordStore.opened(): OpenRecord = (settled() as StoreState.Ready).record

internal fun changed(record: String, part: String, change: (JsonElement) -> JsonElement): String =
    Json.parseToJsonElement(record).jsonObject.let { JsonObject(it + (part to change(it.getValue(part)))) }.toString()

internal fun rows(record: String, metric: String): List<JsonObject> =
    Json.parseToJsonElement(record).jsonObject.getValue("measurements").jsonArray.map { it.jsonObject }.filter { it.getValue("metricType").jsonPrimitive.content == metric }

internal fun valueOn(record: String, metric: String, day: String): Double? =
    rows(record, metric).lastOrNull { it.getValue("recordedAt").jsonPrimitive.content.startsWith(day) }?.getValue("value")?.jsonPrimitive?.double

internal fun units(record: String): String = Json.parseToJsonElement(record).jsonObject.getValue("profile").jsonObject.getValue("unitSystem").jsonPrimitive.content

/** The record as it was before blood tests had a table of their own. */
internal fun beforeTheMove(record: String): String = changed(record, "measurements") { rows ->
    val old = mapOf("id" to "old-ldl", "metricType" to "ldl", "recordedAt" to "2026-02-02", "createdAt" to "2026-02-02T09:00:00.000Z", "source" to "manual", "status" to "active")
    JsonArray(rows.jsonArray + JsonObject(old.mapValues { JsonPrimitive(it.value) } + ("value" to JsonPrimitive(2.9))))
}
