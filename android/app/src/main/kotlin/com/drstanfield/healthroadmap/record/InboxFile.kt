package com.drstanfield.healthroadmap.record

import java.io.File

internal class InboxFile(
    folder: File,
    private val disk: Disk,
    internal val cache: File,
    private val locked: (() -> Unit) -> Unit,
    private val saveConfirmed: (File, String) -> Unit,
) {
    private val list = File(folder, "inbox.json")
    private val owed = File(folder, "inbox-off")
    private val unlinked = File(folder, "inbox-unlinked")
    private val temporary = listOf(list, owed).map { File(folder, ".${it.name}.tmp") }

    fun load() = disk.read(list)?.decodeToString(throwOnInvalidSequence = true)

    fun save(text: String) = saveConfirmed(list, text)

    fun remove() = locked { delete(listOf(list, temporary.first())) }

    fun owesOff() = runCatching { disk.read(owed) != null }.getOrDefault(true)

    fun oweOff() = saveConfirmed(owed, "")

    fun clearOff() = locked { delete(listOf(owed, temporary.last())) }

    // An interrupted sign-in can also leave an account without a provider. Only an unlink cancels a debt.
    fun unlink(provider: File) {
        if (cache.exists() || (temporary + owed + list).any { disk.read(it) != null }) disk.rename(provider, unlinked)
        else disk.remove(provider)
    }

    fun finishDisconnect() = runCatching {
        if (disk.read(unlinked) != null) locked {
            check(cache.deleteRecursively())
            delete(temporary + list + owed)
            delete(listOf(unlinked))
        }
    }.isSuccess

    fun cleanUp(erase: Boolean) = runCatching {
        check(cache.deleteRecursively())
        clear(if (erase) temporary + list + owed + unlinked else temporary)
    }.isSuccess

    private fun clear(files: List<File>) {
        if (files.any { disk.read(it) != null }) locked { delete(files) }
    }

    private fun delete(files: List<File>) {
        for (file in files) {
            if (disk.read(file) != null) disk.remove(file)
            check(disk.read(file) == null)
        }
        disk.syncFolder(checkNotNull(list.parentFile))
    }
}
