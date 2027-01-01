package com.drstanfield.healthroadmap

import android.app.Application
import android.content.pm.ApplicationInfo
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.PlayAuthorization
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.record.RecordFile
import com.drstanfield.healthroadmap.record.RecordResult
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.SyncFile
import com.drstanfield.healthroadmap.reminders.PhoneDelivery
import com.drstanfield.healthroadmap.reminders.Reminders
import com.drstanfield.healthroadmap.healthconnect.LiveAccess
import com.drstanfield.healthroadmap.healthconnect.PhoneReader
import java.io.File

private val appStores = AppStores()

/** One store for every screen of the app. `sample` asks for the made-up record in its own folder, which only a debug build gives. */
fun recordStore(app: Application, sample: Boolean): RecordStore = appStores.recordStore(app, sample)

internal class AppStores {
    private val stores = mutableMapOf<Boolean, RecordStore>()

    fun recordStore(app: Application, sample: Boolean): RecordStore = synchronized(stores) {
        if (stores.isEmpty()) {
            File(app.cacheDir, "originals").deleteRecursively()
            app.exports.deleteRecursively()
            com.drstanfield.healthroadmap.upload.sweepUploads(app)
        }
        val debug = app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        stores.getOrPut(sample && debug) {
            if (sample && debug) RecordStore(sampleFile(app)) { EngineHost.open(app.assets) }
            else {
                val live = if (BuildConfig.HEALTH_CONNECT) LiveAccess(File(app.noBackupFilesDir, "health-connected"), PhoneReader(app)) else null
                if (!BuildConfig.DROPBOX_SYNC && !BuildConfig.GOOGLE_DRIVE_SYNC) localStore(app, live)
                else RecordStore(dropbox(app).providers, Reminders(PhoneDelivery(app)), live) { EngineHost.open(app.assets, it) }
            }
        }
    }
}

private fun localStore(app: Application, live: LiveAccess?): RecordStore {
    val file = RecordFile(app)
    return RecordStore(file, Reminders(PhoneDelivery(app)), live) {
        // A build without sync must never edit a linked file without its pending mark.
        check(file.read(SyncFile.PROVIDER) == RecordResult.Absent)
        EngineHost.open(app.assets)
    }
}

private var dropbox: Dropbox? = null

/** The person's own Dropbox, one for the app. The made-up record has none. */
internal fun dropbox(app: Application): Dropbox = synchronized(appStores) {
    dropbox ?: Dropbox(
        RecordFile(app),
        dropboxEnabled = BuildConfig.DROPBOX_SYNC,
        google = if (BuildConfig.GOOGLE_DRIVE_SYNC) PlayAuthorization(app) else null,
    ).also { dropbox = it }
}

private fun sampleFile(app: Application): RecordFile {
    val folder = File(app.noBackupFilesDir, "Sample").apply { deleteRecursively() }
    return RecordFile(folder).apply { create(app.assets.open("sample-record.json").use { it.readBytes().decodeToString() }) }
}
