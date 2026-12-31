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
import java.io.Closeable
import java.io.File
import java.io.FileDescriptor

/** Saves an invented record in its own process and kills that process before step `what`, or once the save is over. */
class StoppedSaveService : Service() {
    override fun onBind(intent: Intent): IBinder = Messenger(Handler(Looper.getMainLooper(), ::save)).binder

    private fun save(message: Message): Boolean {
        val place = StoppedSave(this)
        val file = RecordFile(place.folder, StoppingDisk(message.what))
        val next = StoppedSave.record("new", large = message.arg2 == 1)
        val result = if (message.arg1 == 1) file.create(next) else file.replace(next, over = StoppedSave.record("old", large = message.arg2 == 1))
        if (result == RecordResult.Saved) place.finished.writeText("saved")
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
        fun record(mark: String, large: Boolean): String =
            List(if (large) 80_000 else 3) { """{"id":"$mark-$it","name":"Invented é 心"}""" }.joinToString(",", """{"$mark":[""", "]}")
    }
}

/** Every write but the last is cut short, so a stop also lands inside the bytes. */
private class StoppingDisk(private val stopBefore: Int) : Disk {
    private var steps = 0

    private fun <T> step(work: Disk.() -> T): T {
        if (steps++ == stopBefore) die()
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
