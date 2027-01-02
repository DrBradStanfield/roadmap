package com.drstanfield.healthroadmap.upload

import android.content.Context
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.bridge.UploadVerdicts
import com.drstanfield.healthroadmap.entry.Unprinted
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.UUID
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

internal open class ReadFailure(val reason: String) : Exception()

internal inline fun <T> reading(reason: String = "unreadable", read: () -> T): T = try {
    read()
} catch (failure: ReadFailure) {
    throw failure
} catch (_: Exception) {
    throw ReadFailure(reason)
} catch (_: OutOfMemoryError) {
    throw ReadFailure(reason)
}

internal class FileRules(answer: String) : Unprinted() {
    private val json = Json { ignoreUnknownKeys = true }
    private val verdicts = reading { json.decodeFromString<UploadVerdicts>(answer) }
    val members get() = verdicts.zipMembers
    val limits = verdicts.limits
    val types = reading { checkNotNull(verdicts.fileTypes) }
    // The generated UploadLimits omits zipBytes.
    val zipBytes = reading {
        json.parseToJsonElement(answer).jsonObject.getValue("limits").jsonObject.getValue("zipBytes").jsonPrimitive.long
    }

    fun type(name: String) = listedType(name) ?: throw ReadFailure("unsupported")

    fun listedType(name: String): String? {
        val leaf = name.substringAfterLast('/')
        if (leaf.lastIndexOf('.') <= 0) return null
        val extension = leaf.substringAfterLast('.').lowercase()
        if (extension == "zip") return "application/zip"
        return types[extension]
    }
}

internal fun InputStream.copyLimited(out: OutputStream, limit: Long): Long {
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    var total = 0L
    while (true) {
        check(!Thread.currentThread().isInterrupted)
        val count = read(buffer)
        if (count < 0) return total
        total += count
        if (total > limit) throw ReadFailure("tooLarge")
        out.write(buffer, 0, count)
    }
}

internal class HeldFile(
    override val name: String,
    override val type: String,
    internal val file: File,
    val original: Boolean,
    override val length: Long = file.length(),
    val scan: List<HeldFile> = emptyList(),
    private val failure: String = "bytesUnreadable",
    private val sources: List<HeldFile> = emptyList(),
) : UploadFile, Unprinted() {
    override fun bytes(): InputStream {
        if (scan.isEmpty()) return stream()
        // Only the hash consumes the joined bytes. The reader gets the individual JPEGs.
        val pages = scan.iterator()
        return java.io.SequenceInputStream(object : java.util.Enumeration<InputStream> {
            override fun hasMoreElements() = pages.hasNext()
            override fun nextElement() = pages.next().stream()
        })
    }
    fun stream() = reading(failure) { file.inputStream() }
    fun digest() = reading("bytesUnreadable") {
        val hash = MessageDigest.getInstance("SHA-256")
        bytes().use { input ->
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                hash.update(buffer, 0, count)
            }
        }
        "sha256-" + hash.digest().toHexString()
    }

    fun answer() = File(file.parentFile, "pages").deleteRecursively()
    fun forget() {
        sources.forEach { it.forget() }
        scan.forEach { it.file.parentFile!!.deleteRecursively() }
        file.parentFile!!.deleteRecursively()
    }
}

internal fun File.child() = File(this, UUID.randomUUID().toString()).also { check(it.mkdir()) }

internal fun sweepUploads(context: Context) {
    for (name in listOf("uploads", "upload-camera")) {
        val root = File(context.cacheDir, name)
        if (name == "upload-camera") root.listFiles()?.forEach { folder ->
            folder.listFiles()?.forEach { context.releaseShot(it) }
        }
        root.deleteRecursively()
    }
}

internal class UploadCache(
    internal val context: Context, internal val rules: FileRules,
    folder: File = File(context.cacheDir, "uploads"),
) : AutoCloseable {
    internal val root = folder.apply { mkdirs() }.child()
    internal val camera = File(context.cacheDir, "upload-camera").apply { mkdir() }.child()

    internal fun hold(name: String, type: String, original: Boolean, write: (File) -> Unit): HeldFile = reading {
        val directory = root.child()
        try {
            val file = File(directory, "source")
            write(file)
            if (file.length() == 0L) throw ReadFailure("empty")
            HeldFile(name, type, file, original)
        } catch (error: Throwable) {
            directory.deleteRecursively()
            throw error
        }
    }

    override fun close() {
        camera.listFiles()?.forEach { context.releaseShot(it) }
        camera.deleteRecursively()
        root.deleteRecursively()
    }
}
