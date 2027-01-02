package com.drstanfield.healthroadmap.upload

import android.util.Base64
import android.util.Base64OutputStream
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.engine.EngineClient
import java.io.File
import java.io.OutputStream
import java.util.UUID
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.*

internal class PhoneUploads(
    private val cache: UploadCache, private val engine: EngineClient, picked: List<HeldFile>,
) : UploadFiles {
    override val picks = picked.associateBy { UUID.randomUUID().toString() }
    private val sources = picks.toMutableMap()
    private val members = mutableMapOf<String, Archive.Member>()
    private val pageCuts = mutableSetOf<String>()
    @Synchronized override fun cutPages(id: String) = id in pageCuts

    private val converted = mutableMapOf<String, HeldFile>()

    override suspend fun list(id: String): Map<String, UploadFile> {
        val archive = Archive(picks.getValue(id), cache.rules)
        val names = archive.names
        val request = buildJsonObject { put("zipMembers", Json.encodeToJsonElement(names)) }
        val verdicts = checkNotNull(engine.uploadVerdicts(request.toString()))
        val checked = archive.checked(verdicts.zipMembers)
        val context = currentCoroutineContext()
        synchronized(this) {
            context.ensureActive()
            checked.forEach { members["$id:${it.index}"] = it }
        }
        // Admission needs even the skipped names for the review's refusal counts.
        return names.indices.associate { index ->
            "$id:$index" to object : UploadFile {
                override val name = names[index]
                override val length = archive.length(index)
                override val type = ""
                override fun bytes(): Nothing = error("Listing only")
            }
        }
    }

    @Synchronized override fun originals() = sources.filterValues { it.original && it.file.isFile }

    @Synchronized override fun file(id: String) =
        sources.getOrPut(id) { members.getValue(id).read(cache) }

    override suspend fun convert(id: String): UploadFiles.Pages {
        val source = file(id)
        val pages = source.convert(cache.rules)
        val context = currentCoroutineContext()
        try {
            val folder = File(source.file.parentFile, "pages").apply { mkdir() }
            val target = File(folder, "body")
            target.outputStream().buffered().use { out ->
                out.write('['.code)
                pages.files.forEachIndexed { index, page ->
                    context.ensureActive()
                    if (index > 0) out.write(','.code)
                    out.page(page)
                    if (page !== source && source.scan.isEmpty()) page.file.delete()
                }
                out.write(']'.code)
            }
            synchronized(this) {
                context.ensureActive()
                if (pages.total > pages.files.size) pageCuts.add(id)
                converted[id] = HeldFile(source.name, "application/json", target, false)
            }
            return UploadFiles.Pages(pages.files.size, pages.truncated)
        } catch (error: Throwable) {
            source.answer()
            throw error
        }
    }

    @Synchronized override fun pages(id: String) = converted.getValue(id)

    @Synchronized override fun dropPages(id: String) {
        converted.remove(id)
        sources[id]?.let { if (it.original) it.answer() else it.forget() }
    }

    @Synchronized override fun forget(id: String) {
        members.remove(id)
        converted.remove(id)
        sources.remove(id)?.forget()
    }

    override fun close() = cache.close()
}

private fun OutputStream.page(page: HeldFile) {
    if (page.type == "text/plain") {
        val text = buildJsonObject {
            put("type", "text")
            put("content", page.file.readText())
        }
        write(text.toString().toByteArray())
    } else {
        write("""{"type":"image","mimeType":"image/jpeg","content":"""".toByteArray())
        Base64OutputStream(this, Base64.NO_WRAP or Base64.NO_CLOSE).use { encoded ->
            page.stream().use { it.copyTo(encoded) }
        }
        write("\"}".toByteArray())
    }
}
