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
import com.drstanfield.healthroadmap.engine.EngineHost
import java.io.Closeable
import java.io.File
import java.io.FileDescriptor
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking

/** Saves an invented record, erases the one that is there, or takes a step of the cloud's port, in its own process, and kills that process before step `what` or once the work is over. */
class StoppedSaveService : Service() {
    override fun onBind(intent: Intent): IBinder = Messenger(Handler(Looper.getMainLooper(), ::save)).binder

    private fun save(message: Message): Boolean {
        val place = StoppedSave(this)
        if (message.arg1 == StoppedSave.ERASE) erase(place, StoppingDisk(message.what, counting = false))
        if (message.arg1 == StoppedSave.CONNECT) connect(place, StoppingDisk(message.what))
        if (message.arg1 == StoppedSave.PORT) port(place, StoppingDisk(message.what))
        val file = RecordFile(place.folder, StoppingDisk(message.what))
        val next = StoppedSave.record("new", large = message.arg2 == 1)
        val result = if (message.arg1 == 1) file.create(next) else file.replace(next, over = StoppedSave.record("old", large = message.arg2 == 1))
        if (result == RecordResult.Saved) place.finished.writeText("saved")
        die()
    }

    private fun connect(place: StoppedSave, disk: StoppingDisk): Nothing {
        val file = RecordFile(place.folder, disk)
        val kept = CloudFiles(file).connect("dropbox", "dbid:made-up", firstConnect = true) { true }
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
    val finished = File(root, "finished")

    fun reset() {
        root.deleteRecursively()
        check(root.mkdir())
    }

    companion object {
        const val ERASE = 2
        const val CONNECT = 3
        const val PORT = 4

        fun record(mark: String, large: Boolean): String =
            List(if (large) 80_000 else 3) { """{"id":"$mark-$it","name":"Invented é 心"}""" }.joinToString(",", """{"$mark":[""", "]}")
    }
}

/** Every write but the last is cut short, so a stop also lands inside the bytes. */
private class StoppingDisk(private val stopBefore: Int, @Volatile var counting: Boolean = true) : Disk {
    private var steps = 0

    private fun <T> step(work: Disk.() -> T): T {
        if (counting && steps++ == stopBefore) die()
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
