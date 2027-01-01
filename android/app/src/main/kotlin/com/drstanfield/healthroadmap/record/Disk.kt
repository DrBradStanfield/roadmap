package com.drstanfield.healthroadmap.record

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants.EDQUOT
import android.system.OsConstants.EEXIST
import android.system.OsConstants.ENOENT
import android.system.OsConstants.ENOSPC
import android.system.OsConstants.O_CREAT
import android.system.OsConstants.O_RDONLY
import android.system.OsConstants.O_TRUNC
import android.system.OsConstants.O_WRONLY
import java.io.Closeable
import java.io.File
import java.io.FileDescriptor
import java.io.FileInputStream
import java.io.RandomAccessFile

/** The steps of a save, one system call each, so a test can stop between any two. Each throws when it fails. */
internal interface Disk {
    /** Does nothing when the folder is there. */
    fun makeFolder(folder: File)

    /** Waits until no other process holds it. */
    fun lock(file: File): Closeable

    /** Null only when nothing is there. */
    fun read(file: File): ByteArray?
    fun create(file: File): FileDescriptor
    fun openFolder(folder: File): FileDescriptor

    /** Answers how many bytes it wrote, which can be fewer than asked. */
    fun write(open: FileDescriptor, bytes: ByteArray, from: Int, count: Int): Int
    fun sync(open: FileDescriptor)
    fun close(open: FileDescriptor)
    fun rename(from: File, to: File)
    fun remove(file: File)

    /** Whether a step threw this because the phone, or the app's share of it, is full. */
    fun isFull(error: Exception): Boolean
}

internal object PhoneDisk : Disk {
    override fun makeFolder(folder: File) = try {
        Os.mkdir(folder.path, "700".toInt(8))
    } catch (error: ErrnoException) {
        if (error.errno != EEXIST) throw error else Unit
    }

    // Java's lock is held for the whole process and throws when a second thread asks, so RecordFile takes its own first.
    override fun lock(file: File): Closeable {
        val open = RandomAccessFile(file, "rw")
        try {
            open.channel.lock()
        } catch (error: Exception) {
            open.close()
            throw error
        }
        return Closeable { runCatching { open.close() } }
    }

    override fun read(file: File): ByteArray? {
        val open = try {
            Os.open(file.path, O_RDONLY, 0)
        } catch (error: ErrnoException) {
            if (error.errno == ENOENT) return null else throw error
        }
        return try {
            FileInputStream(open).readBytes()
        } finally {
            Os.close(open)
        }
    }

    override fun create(file: File): FileDescriptor = Os.open(file.path, O_WRONLY or O_CREAT or O_TRUNC, "600".toInt(8))

    override fun openFolder(folder: File): FileDescriptor = Os.open(folder.path, O_RDONLY, 0)

    override fun write(open: FileDescriptor, bytes: ByteArray, from: Int, count: Int): Int = Os.write(open, bytes, from, count)

    override fun sync(open: FileDescriptor) = Os.fsync(open)

    override fun close(open: FileDescriptor) = Os.close(open)

    // Rename replaces its target. Android refuses link(), which would not, so RecordFile looks first, under the lock.
    override fun rename(from: File, to: File) = Os.rename(from.path, to.path)

    override fun remove(file: File) = Os.remove(file.path)

    // RandomAccessFile hands the system's error on as the cause of its own.
    override fun isFull(error: Exception): Boolean =
        (error as? ErrnoException ?: error.cause as? ErrnoException)?.errno.let { it == ENOSPC || it == EDQUOT }
}

internal fun Disk.syncFolder(folder: File) {
    val open = openFolder(folder)
    try {
        sync(open)
    } finally {
        close(open)
    }
}
