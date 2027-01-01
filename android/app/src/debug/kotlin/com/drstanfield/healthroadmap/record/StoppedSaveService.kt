package com.drstanfield.healthroadmap.record

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.Process
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.cloud.Dropbox
import com.drstanfield.healthroadmap.cloud.OneDriveRecord
import com.drstanfield.healthroadmap.cloud.FakeDropbox
import com.drstanfield.healthroadmap.cloud.DropboxSignIn
import com.drstanfield.healthroadmap.cloud.DropboxTokens
import com.drstanfield.healthroadmap.cloud.DropboxWeb
import com.drstanfield.healthroadmap.cloud.SealedFiles
import com.drstanfield.healthroadmap.cloud.SignInState
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.HttpReply
import com.drstanfield.healthroadmap.engine.HttpSender
import com.drstanfield.healthroadmap.engineupdates.Bundled
import com.drstanfield.healthroadmap.engineupdates.EngineBoot
import com.drstanfield.healthroadmap.engineupdates.EngineStore
import com.drstanfield.healthroadmap.engineupdates.Event
import com.drstanfield.healthroadmap.engineupdates.Update
import com.drstanfield.healthroadmap.engineupdates.UpdateLoop
import com.drstanfield.healthroadmap.engine.valueOrNull
import java.time.Instant
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.drstanfield.healthroadmap.engineupdates.asset
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.upload.Capture
import com.drstanfield.healthroadmap.upload.FileRules
import com.drstanfield.healthroadmap.upload.UploadCache
import java.io.Closeable
import java.io.File
import java.io.FileDescriptor
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json

/** Saves an invented record, erases the one that is there, or takes a step of the cloud's port, in its own process, and kills that process before step `what` or once the work is over. */
class StoppedSaveService : Service() {
    override fun onBind(intent: Intent): IBinder = Messenger(Handler(Looper.getMainLooper(), ::save)).binder

    private fun save(message: Message): Boolean {
        val place = StoppedSave(this)
        if (message.arg1 == StoppedSave.INBOX) {
            val steps = StoppingDisk(message.what)
            runBlocking { place.inbox(this@StoppedSaveService, message.arg2, steps::request) }
            place.finished.writeText("done")
            die()
        }
        if (message.arg1 == StoppedSave.CAMERA) {
            val rules = runBlocking {
                EngineHost.open(assets).use { FileRules(checkNotNull(EngineClient(it, "").uploadRules())) }
            }
            val cache = UploadCache(this, rules)
            cache.hold("page.jpg", "image/jpeg", false) { it.writeBytes(byteArrayOf(1)) }
            Capture(cache)
            die()
        }
        if (message.arg1 == StoppedSave.RESTART) {
            val erase = message.what == 1
            Thread { restart(place, erase) }.start()
            return true
        }
        if (message.arg1 == StoppedSave.TRIAL) trial(place, message.what)
        if (message.arg1 in StoppedSave.LIFT..StoppedSave.LEAVE) driveStore(place, message.arg1, StoppingDisk(message.what, counting = false))
        if (message.arg1 == StoppedSave.RECOVERY) recovery(place, StoppingDisk(message.what, counting = false))
        val drive = message.arg2 >= 2
        if (message.arg1 == StoppedSave.CLOUD_ERASE) cloudErase(place, drive, StoppingDisk(message.what, counting = false), message.arg2 % 2 == 1)
        if (message.arg1 == StoppedSave.OFFLINE) offline(place, drive, StoppingDisk(message.what, counting = false))
        if (message.arg1 == StoppedSave.ERASE) erase(place, StoppingDisk(message.what, counting = false))
        if (message.arg1 == StoppedSave.CONNECT) connect(place, drive, StoppingDisk(message.what))
        if (message.arg1 == StoppedSave.DISCONNECT) disconnect(place, drive, StoppingDisk(message.what, counting = false))
        if (message.arg1 == StoppedSave.PORT) port(place, StoppingDisk(message.what))
        if (message.arg1 == StoppedSave.SIGN_IN) signIn(place, StoppingDisk(message.what))
        val file = RecordFile(place.folder, StoppingDisk(message.what))
        val next = StoppedSave.record("new", large = message.arg2 == 1)
        val result = if (message.arg1 == 1) file.create(next) else file.replace(next, over = StoppedSave.record("old", large = message.arg2 == 1))
        if (result == RecordResult.Saved) place.finished.writeText("saved")
        die()
    }

    private fun restart(place: StoppedSave, erase: Boolean): Nothing = runBlocking {
        val facts = Json.decodeFromString<Bundled>(asset("health-engine.json")).copy(version = 0)
        val pins = mapOf("test" to place.publicKey.readText())
        val boot = EngineBoot(this@StoppedSaveService, Event.Background, EngineStore(place.engines), facts, pins)
        val file = RecordFile(place.folder)
        val remote = place.remote()
        val box = Dropbox(file, remote, "StoppedSave")
        val loop = UpdateLoop { error("no network") }
        val record = RecordStore(file, box, null, { boot }, loop) { EngineHost.open(assets, it) }
        record.syncStatus.first { it.status == "synced" }
        val text = checkNotNull(remote.record)
        if (erase) {
            val erased = checkNotNull(record.uploads.erase(text, Instant.now()).valueOrNull())
            check(box.files.read() != null && box.files.write(erased.record) == null)
            place.cloud.writeText(erased.record)
            place.finished.writeText("mirrored")
            die()
        }
        // The first open writes the upgraded record after it says synced.
        while (file.read(SyncFile.PENDING) != RecordResult.Absent) delay(10)
        loop.send(Update.Action.Check)
        loop.send(Update.Action.Found)
        launch {
            val cover = loop.state.first { it is Update.Restarting } as Update.Restarting
            cover.drawn.complete(Unit)
        }
        record.swap(boot.foreground(), loop, Job(), {
            place.cloud.writeText(checkNotNull(remote.record))
            place.phone.writeText((file.read() as RecordResult.Record).text)
            place.count.writeText((file.read(SyncFile.COUNTED) as RecordResult.Record).text)
            place.finished.writeText("restart")
            die()
        }) { true }
        die()
    }

    private fun trial(place: StoppedSave, stop: Int): Nothing = runBlocking {
        var index = 0
        fun step() { if (index++ == stop) die() }
        val facts = Json.decodeFromString<Bundled>(asset("health-engine.json")).copy(version = 0)
        val store = EngineStore(place.engines, ::step)
        val pins = mapOf("test" to place.publicKey.readText())
        val boot = EngineBoot(this@StoppedSaveService, Event.Foreground, store, facts, pins, ::step)
        val record = RecordStore(RecordFile(place.folder), null, null, { boot }) { EngineHost.open(assets, it) }
        record.state.first { it is StoreState.Ready || it is StoreState.Closed }
        record.firstRunUnderWay()
        val health = checkNotNull(record.open).health
        if (stop == StoppedSave.BEFORE_FRAME) {
            place.finished.writeText("opened")
            die()
        }
        record.frameDrawn(health)
        record.firstRunUnderWay()
        if (store.locked(0) { ledger.proven.isNotEmpty() }) place.finished.writeText("drawn")
        die()
    }

    private fun disconnect(place: StoppedSave, drive: Boolean, disk: StoppingDisk): Nothing = runBlocking {
        val file = RecordFile(place.folder, disk)
        val port = CloudFiles(file)
        check(port.connect(if (drive) "google-drive" else "dropbox", "made-up", false) {
            if (drive) file.keep(SyncFile.DRIVE_HINT, "hint") else file.keep(SyncFile.TOKENS, "test-token-good")
        } == Kept.YES)
        disk.counting = true
        val text = StoppedSave.record("new", large = false)
        val copied = port.copyDown {
            port.read()
            port.write(text) == null && port.read() == text
        }
        if (copied != null && port.disconnect(copied)) place.finished.writeText("disconnected")
        die()
    }

    private fun connect(place: StoppedSave, drive: Boolean, disk: StoppingDisk): Nothing {
        val file = RecordFile(place.folder, disk)
        val kept = if (drive) runBlocking {
            val google = OneDriveRecord("")
            val grant = checkNotNull(Dropbox(file, google, "StoppedSave", google).drive)
            grant.begin()
            grant.returned(grant.state.value as SignInState.Consent, Intent())
            grant.keep((grant.state.value as SignInState.Done).signedIn, true)
        } else CloudFiles(file).connect("dropbox", "dbid:made-up", firstConnect = true) { true }
        if (kept == Kept.YES) place.finished.writeText("connected")
        die()
    }

    /** What the engine asks for one edit: mark it, read, write. */
    private fun port(place: StoppedSave, disk: StoppingDisk): Nothing {
        val port = CloudFiles(RecordFile(place.folder, disk))
        port.pending("set")
        port.read()
        if (port.write(StoppedSave.record("new", large = false)) == null) place.finished.writeText("written")
        die()
    }

    /** A whole sign-in, with a made-up Dropbox that notes whether the attempt was still on file when its code was used. */
    private fun signIn(place: StoppedSave, disk: StoppingDisk): Nothing = runBlocking {
        val file = RecordFile(place.folder, disk)
        val http = HttpSender {
            if (File(place.folder, SyncFile.ATTEMPT.fileName).exists()) place.usedTwice.writeText("yes")
            HttpReply.Answered(200, "", emptyMap(), """{"access_token":"test-token-good","refresh_token":"test-refresh-good","expires_in":14400,"account_id":"dbid:made-up"}""".encodeToByteArray())
        }
        val sealed = SealedFiles(file, "StoppedSave")
        val signIn = DropboxSignIn(sealed, CloudFiles(file), DropboxTokens(sealed, http), http)
        val state = signIn.begin()!!.substringAfter("&state=").substringBefore("&")
        signIn.returned("${DropboxWeb.REDIRECT}?code=made-up&state=$state")
        val done = signIn.state.first { it is SignInState.Done } as SignInState.Done
        if (signIn.keep(done.signedIn, firstConnect = true) == Kept.YES) place.finished.writeText("signed in")
        die()
    }

    private fun driveStore(place: StoppedSave, work: Int, disk: StoppingDisk): Nothing = runBlocking {
        val remote = place.drive()
        val http = HttpSender { request ->
            disk.request()
            remote.send(request).also {
                remote.copies["record"]?.let { place.cloud.writeText(it) }
                disk.request()
            }
        }
        val box = Dropbox(RecordFile(place.folder, disk), http, "StoppedSave", remote)
        lateinit var host: EngineHost
        val store = RecordStore(box.providers) { ports -> EngineHost.open(assets, ports).also { host = it } }
        val initial = if (work == StoppedSave.LIFT) "onPhone" else "synced"
        store.syncStatus.first { it.status == initial }
        disk.counting = true
        when (work) {
            StoppedSave.LIFT -> {
                val grant = checkNotNull(box.drive)
                store.beginSignIn(grant.provider)
                grant.returned(grant.state.value as SignInState.Consent, Intent())
                store.syncStatus.first { it.status == "synced" }
            }
            StoppedSave.UPLOAD -> {
                val seen = checkNotNull(store.open).seen
                val next = if (seen.units == "si") "conventional" else "si"
                check(store.save(EngineEdit.Units(next), seen) == SaveResult.Saved)
                host.call(EngineDoor.CLOUD_FLUSH, emptyList())
                store.syncStatus.first { it.status == "synced" }
            }
            StoppedSave.LEAVE -> {
                val ask = store.disconnect() as Disconnect.Question
                check(store.disconnect(ask) == Disconnect.Done)
            }
        }
        place.finished.writeText("done")
        die()
    }

    private fun cloudErase(place: StoppedSave, drive: Boolean, disk: StoppingDisk, offline: Boolean): Nothing = runBlocking {
        val google = if (drive) place.drive() else null
        val remote = place.remote()
        val http = HttpSender { request ->
            disk.request()
            val reply = if (offline && (request.url.endsWith("/upload") || request.method == "PATCH")) HttpReply.Unreached(-1009) else google?.send(request) ?: remote.send(request)
            reply.also {
                place.cloud.writeText(google?.record ?: checkNotNull(remote.record))
                disk.request()
            }
        }
        val box = Dropbox(RecordFile(place.folder, disk), http, "StoppedSave", google)
        val store = RecordStore(box.providers) { EngineHost.open(assets, it) }
        store.syncStatus.first { it.status == "synced" }
        disk.counting = true
        store.eraser.send(EraseEvent.Asked)
        val ended = store.eraser.state.first { it is Erase.Finished }
        if (ended.recordDeleted) place.finished.writeText("deleted")
        die()
    }

    private fun recovery(place: StoppedSave, disk: StoppingDisk): Nothing = runBlocking {
        val remote = place.drive()
        val http = HttpSender { request ->
            if (!disk.counting) HttpReply.Unreached(-1009) else remote.send(request).also { place.cloud.writeText(remote.record) }
        }
        val box = Dropbox(RecordFile(place.folder, disk), http, "StoppedSave", remote)
        val store = RecordStore(box.providers) { EngineHost.open(assets, it) }
        store.syncStatus.first { it.status == "problem" }
        disk.counting = true
        val ask = store.leaveRecovery() as Disconnect.Question
        check(store.leaveRecovery(ask) == Disconnect.NothingCopied)
        place.finished.writeText("done")
        die()
    }

    private fun offline(place: StoppedSave, drive: Boolean, disk: StoppingDisk): Nothing = runBlocking {
        val box = Dropbox(RecordFile(place.folder, disk), HttpSender { HttpReply.Unreached(-1009) }, "StoppedSave", if (drive) OneDriveRecord("") else null)
        val store = RecordStore(box.providers) { EngineHost.open(assets, it) }
        store.syncStatus.first { it.status == "problem" }
        val seen = checkNotNull(store.open).seen
        val next = if (seen.units == "si") "conventional" else "si"
        disk.counting = true
        if (store.save(EngineEdit.Units(next), seen) == SaveResult.Saved) place.finished.writeText("saved")
        die()
    }

    /** Only the erase's own steps count, once the store has opened the record. */
    private fun erase(place: StoppedSave, disk: StoppingDisk): Nothing = runBlocking {
        val store = RecordStore(RecordFile(place.folder, disk)) { EngineHost.open(assets) }
        store.state.first { it is StoreState.Ready || it is StoreState.Closed }
        disk.counting = true
        store.eraser.send(EraseEvent.Asked)
        if (store.eraser.state.first { it != Erase.Erasing } is Erase.ConfirmingLocal) store.eraser.send(EraseEvent.Confirmed)
        val ended = store.eraser.state.first { it is Erase.Finished }
        if (ended == Erase.Finished(EraseOutcome.Deleted)) place.finished.writeText("deleted")
        die()
    }
}

internal class StoppedSave(context: Context) {
    private val root = File(context.noBackupFilesDir, "StoppedSave")
    val folder = File(root, "Record")
    val engines = File(root, "Engine")
    val publicKey = File(root, "public-key")
    val phone = File(root, "phone")
    val count = File(root, "count")
    val cloud = File(root, "cloud")
    fun drive() = OneDriveRecord(cloud.readText())
    fun remote() = FakeDropbox().apply {
        files["/health-roadmap.json"] = FakeDropbox.Kept("start", cloud.readBytes())
    }
    val finished = File(root, "finished")
    val usedTwice = File(root, "used-twice")

    fun reset() {
        root.deleteRecursively()
        check(root.mkdir())
    }

    companion object {
        const val ERASE = 2
        const val CONNECT = 3
        const val PORT = 4
        const val SIGN_IN = 5
        const val OFFLINE = 6
        const val RESTART = 16
        const val INBOX = 15
        const val TRIAL = 12
        const val RECOVERY = 13
        const val CAMERA = 14
        const val BEFORE_FRAME = -1
        const val DISCONNECT = 7
        const val CLOUD_ERASE = 8
        const val LIFT = 9
        const val UPLOAD = 10
        const val LEAVE = 11

        fun record(mark: String, large: Boolean): String =
            List(if (large) 80_000 else 3) { """{"id":"$mark-$it","name":"Invented é 心"}""" }.joinToString(",", """{"$mark":[""", "]}")
    }
}

/** Every write but the last is cut short, so a stop also lands inside the bytes. */
private class StoppingDisk(private val stopBefore: Int, @Volatile var counting: Boolean = true) : Disk {
    private var steps = 0

    @Synchronized fun request() {
        if (counting && steps++ == stopBefore) die()
    }

    private fun <T> step(work: Disk.() -> T): T {
        request()
        return PhoneDisk.work()
    }

    override fun makeFolder(folder: File) = step { makeFolder(folder) }
    override fun lock(file: File): Closeable = step { lock(file) }
    override fun read(file: File): ByteArray? = step { read(file) }
    override fun create(file: File): FileDescriptor = step { create(file) }
    override fun openFolder(folder: File): FileDescriptor = step { openFolder(folder) }
    override fun write(open: FileDescriptor, bytes: ByteArray, from: Int, count: Int): Int =
        step { write(open, bytes, from, minOf(count, bytes.size / 2 + 1)) }
    override fun sync(open: FileDescriptor) = step { sync(open) }
    override fun close(open: FileDescriptor) = step { close(open) }
    override fun rename(from: File, to: File) = step { rename(from, to) }
    override fun remove(file: File) = step { remove(file) }
    override fun isFull(error: Exception) = PhoneDisk.isFull(error)
}

private fun die(): Nothing {
    Process.killProcess(Process.myPid())
    while (true) Thread.sleep(1_000)
}
