package com.drstanfield.healthroadmap.upload

import com.drstanfield.healthroadmap.bridge.UploadVerdict
import com.drstanfield.healthroadmap.entry.Unprinted
import java.util.zip.CRC32
import java.util.zip.CheckedInputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipFile

internal fun insideArchive(path: String): Boolean {
    val parts = path.replace('\\', '/').split('/')
    return parts.first().isNotEmpty() && ':' !in parts.first() && ".." !in parts && '\u0000' !in path
}

internal class Archive(private val source: HeldFile, private val rules: FileRules) : Unprinted() {
    private val entries = reading("zipUnreadable") {
        check(source.type == "application/zip" && source.length <= rules.zipBytes)
        ZipFile(source.file).use { zip ->
            val names = mutableSetOf<String>()
            zip.entries().asSequence().onEach {
                // ZipFile opens by name, so an ambiguous index cannot be used.
                check(insideArchive(it.name) && names.add(it.name))
            }.filterNot { it.isDirectory }.toList()
        }
    }
    fun length(index: Int) = entries[index].size
    val names get() = entries.map { it.name }

    fun checked(verdicts: List<UploadVerdict>): List<Member> = reading("zipUnreadable") {
        check(verdicts.size == entries.size)
        val limits = rules.limits
        var remaining = limits.folderBytes
        entries.indices.filter { verdicts[it] == UploadVerdict.KEEP }
            .take(limits.zipMembers.toInt()).map { index ->
                val entry = entries[index]
                check(entry.size >= 0 && entry.compressedSize >= 0)
                check(entry.method == ZipEntry.DEFLATED ||
                    (entry.method == ZipEntry.STORED && entry.compressedSize == entry.size))
                if (entry.size > minOf(remaining, limits.fileBytes)) throw ReadFailure("tooLarge")
                remaining -= entry.size
                Member(index, entry, source, rules.type(entry.name))
            }
    }

    class Member internal constructor(
        val index: Int,
        private val entry: ZipEntry,
        private val source: HeldFile,
        private val type: String
    ) : Unprinted() {
        val name get() = entry.name
        val length get() = entry.size

        fun read(files: UploadFiles): HeldFile = reading("zipUnreadable") {
            check(type != "application/zip")
            files.hold(source.name + "/" + name, type, true) { target ->
                reading("zipUnreadable") {
                    ZipFile(source.file).use { zip ->
                        val crc = CRC32()
                        CheckedInputStream(checkNotNull(zip.getInputStream(entry)), crc).use { input ->
                            val actual = target.outputStream().use { input.copyLimited(it, length) }
                            check(actual == length && crc.value == entry.crc)
                        }
                    }
                }
            }
        }
    }
}
