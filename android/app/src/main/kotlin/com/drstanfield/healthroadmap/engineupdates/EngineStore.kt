package com.drstanfield.healthroadmap.engineupdates

import android.content.Context
import com.drstanfield.healthroadmap.record.PhoneDisk
import com.drstanfield.healthroadmap.record.syncFolder
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okio.buffer
import okio.source

private val lock = Any()
private val download = Regex("[0-9]+\\.(js|manifest\\.(json|sig))")
private val diskJson = Json { encodeDefaults = true }

internal class EngineStore(
    private val folder: File,
    private val step: () -> Unit = {},
    private val syncFolder: (File) -> Unit = PhoneDisk::syncFolder,
) {
    constructor(context: Context) : this(File(context.noBackupFilesDir, "Engine"))

    fun <T> locked(bundled: Long, work: Session.() -> T): T = synchronized(lock) {
        check(folder.mkdirs() || folder.isDirectory)
        RandomAccessFile(folder.resolve(".lock"), "rw").use { file ->
            file.channel.lock().use { Session(bundled).work() }
        }
    }

    inner class Session(private val bundled: Long) {
        var ledger = read()
            private set

        private fun publish(next: Ledger) {
            commit(next)
            ledger = next
        }

        fun decide(event: Event): Long? {
            val (next, chosen) = ledger.transition(event, bundled)
            val dropped = ledger.staged - next.staged
            if (next != ledger) publish(next)
            for (version in dropped) {
                for (suffix in listOf("js", "manifest.json", "manifest.sig")) folder.resolve("$version.$suffix").delete()
            }
            return chosen
        }

        fun source(version: Long, verifier: Verifier): String {
            fun bytes(name: String, limit: Int): ByteArray {
                return folder.resolve("$version.$name").source().buffer().use {
                    require(!it.request(limit + 1L))
                    it.readByteArray()
                }
            }
            val manifest = verifier.signed(bytes("manifest.json", smallLimit), bytes("manifest.sig", smallLimit))
            require(manifest.minAppBuild <= nativeCompatBuild && manifest.version == version)
            require(version in ledger.staged && version > bundled && version !in ledger.bad)
            require(version in ledger.marks.floor..ledger.marks.high && manifest.minVersion <= ledger.marks.floor)
            val bundle = bytes("js", manifest.size)
            manifest.checkBundle(bundle)
            return bundle.decodeToString(throwOnInvalidSequence = true)
        }

        fun checked(at: Long) = publish(ledger.transition(Event.Checked(at), bundled).ledger)

        fun stage(manifest: EngineManifest, bytes: ByteArray, signature: ByteArray, bundle: ByteArray, at: Long) {
            val next = ledger.transition(Event.Stage(manifest, at), bundled).ledger
            val version = manifest.version
            put("$version.manifest.json", bytes)
            put("$version.manifest.sig", signature)
            put("$version.js", bundle)
            publish(next)
        }

        private fun read(): Ledger {
            val saved = load<Ledger>("ledger")
            val mirror = load<Marks>("marks")
            val marks = (mirror ?: Marks()).merge(saved?.marks ?: Marks(bundled))
            val state = saved?.copy(marks = marks) ?: Ledger(marks)
            for (file in checkNotNull(folder.listFiles())) {
                val orphan = download.matches(file.name) && file.name.substringBefore('.').toLongOrNull() !in state.staged
                if (orphan || (file.name.endsWith(".tmp") && file.isFile)) {
                    Files.delete(file.toPath())
                }
            }
            if (saved != state || mirror != marks) commit(state)
            return state
        }
    }

    // Only the ledger publishes a download. The next read raises marks that a stop left behind it.
    private fun commit(state: Ledger) {
        save("ledger", state)
        save("marks", state.marks)
    }

    private inline fun <reified T> save(name: String, value: T) {
        val bytes = diskJson.encodeToString(value).encodeToByteArray()
        put(name, digest(bytes).encodeToByteArray() + bytes)
    }

    private inline fun <reified T> load(name: String): T? {
        val file = folder.resolve(name)
        if (Files.notExists(file.toPath())) return null
        val bytes = file.readBytes()
        if (bytes.size < 64) return null
        val body = bytes.copyOfRange(64, bytes.size)
        if (digest(body) != bytes.decodeToString(0, 64)) return null
        return try {
            diskJson.decodeFromString<T>(body.decodeToString())
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    private fun put(name: String, bytes: ByteArray) {
        val temp = folder.resolve("$name.tmp")
        step()
        temp.outputStream().use {
            it.write(bytes)
            it.fd.sync()
        }
        step()
        Files.move(temp.toPath(), folder.resolve(name).toPath(), ATOMIC_MOVE)
        step()
        syncFolder(folder)
    }
}
