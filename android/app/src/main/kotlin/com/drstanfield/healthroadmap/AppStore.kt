package com.drstanfield.healthroadmap

import android.app.Application
import android.content.pm.ApplicationInfo
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engineupdates.EngineBoot
import com.drstanfield.healthroadmap.engineupdates.EngineDownloader
import com.drstanfield.healthroadmap.engineupdates.Event
import com.drstanfield.healthroadmap.engineupdates.UpdateLoop
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.reminders.PhoneDelivery
import com.drstanfield.healthroadmap.reminders.Reminders
import java.io.File

private val appStores = AppStores()

/** One store for every screen of the app. `sample` asks for the made-up record in its own folder, which only a debug build gives. */
fun recordStore(app: Application, sample: Boolean): RecordStore = appStores.recordStore(app, sample)

internal fun backgroundStore(app: Application) = appStores.recordStore(app, false, Event.Background)

internal class AppStores {
    private val stores = mutableMapOf<Boolean, RecordStore>()

    fun recordStore(app: Application, sample: Boolean, launch: Event.Launch = Event.Foreground): RecordStore = synchronized(stores) {
        if (stores.isEmpty()) {
            app.exports.deleteRecursively()
            com.drstanfield.healthroadmap.upload.sweepUploads(app)
        }
        val debug = app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        stores.getOrPut(sample && debug) {
            if (sample && debug) RecordStore(sampleFile(app)) { EngineHost.open(app.assets) }
            else phoneStore(app, launch)
        }
    }
}

private fun phoneStore(app: Application, launch: Event.Launch): RecordStore {
    val box = if (BuildConfig.DROPBOX_SYNC) dropbox(app) else null
    val file = box?.file ?: RecordFile(app)
    val reminders = Reminders(PhoneDelivery(app))
    val release by lazy { EngineDownloader.forApp(app) }
    val loop = if (BuildConfig.ENGINE_UPDATES) UpdateLoop { release } else null
    return RecordStore(file, box, reminders, { loop?.let { EngineBoot(app, launch) } }, loop) {
        EngineHost.open(app.assets, it)
    }
}

private var dropbox: Dropbox? = null

/** The person's own Dropbox, one for the app. The made-up record has none. */
internal fun dropbox(app: Application): Dropbox = synchronized(appStores) { dropbox ?: Dropbox(RecordFile(app)).also { dropbox = it } }

private fun sampleFile(app: Application): RecordFile {
    val folder = File(app.noBackupFilesDir, "Sample").apply { deleteRecursively() }
    return RecordFile(folder).apply { create(app.assets.open("sample-record.json").use { it.readBytes().decodeToString() }) }
}
