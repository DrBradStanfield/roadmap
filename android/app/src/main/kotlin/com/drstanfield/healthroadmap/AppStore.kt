package com.drstanfield.healthroadmap

import android.app.Application
import android.content.pm.ApplicationInfo
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.reminders.PhoneDelivery
import com.drstanfield.healthroadmap.reminders.Reminders
import java.io.File

private val appStores = AppStores()

/** One store for every screen of the app. `sample` asks for the made-up record in its own folder, which only a debug build gives. */
fun recordStore(app: Application, sample: Boolean): RecordStore = appStores.recordStore(app, sample)

internal class AppStores {
    private val stores = mutableMapOf<Boolean, RecordStore>()

    fun recordStore(app: Application, sample: Boolean): RecordStore = synchronized(stores) {
        if (stores.isEmpty()) app.exports.deleteRecursively()
        val debug = app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        stores.getOrPut(sample && debug) {
            val file = if (sample && debug) sampleFile(app) else RecordFile(app)
            RecordStore(file, if (sample && debug) null else Reminders(PhoneDelivery(app))) { EngineHost.open(app.assets) }
        }
    }
}

private fun sampleFile(app: Application): RecordFile {
    val folder = File(app.noBackupFilesDir, "Sample").apply { deleteRecursively() }
    return RecordFile(folder).apply { create(app.assets.open("sample-record.json").use { it.readBytes().decodeToString() }) }
}
