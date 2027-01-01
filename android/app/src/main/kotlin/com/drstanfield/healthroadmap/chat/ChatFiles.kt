package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.record.PhoneDisk
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE

internal class ChatFiles(private val folder: File, private val sync: (File) -> Unit = ::syncDirectory) {
    private val pair = File(folder, "chat-counter")
    private val consent = File(folder, "consent.chat.v2")

    private val labs = File(folder, "consent.labUpload.v1")
    fun clearLabs() {
        if (Files.deleteIfExists(labs.toPath())) sync(folder)
    }
    fun labsAgreed() = labs.isFile && labs.readText() == "yes"
    fun agreeLabs() = replace(labs, "yes")
    fun withdrawLabs() = replace(labs, "no")

    fun agreed() = consent.isFile && consent.readText() == "yes"
    fun agree() = replace(consent, "yes")
    fun withdraw() = replace(consent, "no")

    fun counter(id: String): Long? {
        if (!pair.isFile) return null
        val row = pair.readText()
        if (row.substringBefore(':') != id) return null
        return row.substringAfter(':', "").toLongOrNull()?.takeIf { it in 1L until 9007199254740991L }
    }

    fun commit(id: String, count: Long) = replace(pair, "$id:$count")

    fun retire(key: PhoneKey) {
        try {
            key.delete()
        } finally {
            Files.deleteIfExists(pair.toPath())
            sync(folder)
        }
    }

    private fun replace(file: File, value: String) {
        val next = File(folder, file.name + ".next")
        next.outputStream().use {
            it.write(value.toByteArray())
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), ATOMIC_MOVE)
        sync(folder)
    }
}

private fun syncDirectory(folder: File) {
    val fd = PhoneDisk.openFolder(folder)
    try {
        PhoneDisk.sync(fd)
    } finally {
        PhoneDisk.close(fd)
    }
}
