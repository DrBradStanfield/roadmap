package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.upload.Upload
import com.drstanfield.healthroadmap.upload.UploadFiles
import com.drstanfield.healthroadmap.upload.UploadRunner
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class UploadRunnerTest {
    private val stage = StoreStage("upload").apply { record.writeText(StoreStage.sample) }
    private val line = ChatLine(
        ChatFiles(stage.folder), HardwareKey(), EducationPost(), ChatTable(appText("shared-chat.json")), { _, _ -> null },
    )

    @After fun leave() { stage.clear() }

    private class Held : UploadFiles, UploadFile {
        override val name = "a.pdf"
        override val type = "application/pdf"
        override val length = 1L
        override val picks = mapOf("f" to this)
        var reads = 0
        var released = 0
        val closed = CompletableDeferred<Unit>()
        override fun bytes() = byteArrayOf(1).inputStream().also { reads++ }
        override fun file(id: String) = this
        override suspend fun list(id: String): Map<String, UploadFile> = error("Unexpected list")
        override suspend fun convert(id: String) = UploadFiles.Pages(1, false)
        override fun pages(id: String) = this
        override fun dropPages(id: String) { released++ }
        override fun forget(id: String) {}
        override fun close() { closed.complete(Unit) }
    }

    @Test fun oneLetterOneWrite() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val files = Held()
            val runner = UploadRunner(this, store, store.opened().seen, files, line) { _, _, _ ->
                buildJsonObject {
                    put("type", "streamEnded")
                    put("now", "2026-11-02T00:00:00.000Z")
                    put("line", """{"status":200,"body":{"success":true,"data":{"classification":"clinic_letter","reportDate":null,"values":[],"additionalValues":[],"unrecognized":[],"document":{"classification":"clinic_letter","title":"Letter","documentDate":"2026-01-01","contentMarkdown":"## Plan","metadata":{}}}}}""")
                }
            }
            runner.pick()
            runner.state.first { it is Upload.Running && it.view.phase == "consent" }
            assertEquals(0, files.reads)
            runner.agree()
            val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
            assertTrue(shown.bodies.getValue("f").contains("Plan"))
            runner.save(shown, mapOf("f" to "Revised"))
            runner.save(shown, mapOf("f" to "Duplicate"))
            runner.state.first { it is Upload.Running && it.view.phase == "done" }
            runner.close()
            files.closed.await()
            assertEquals(1, files.released)
            assertEquals(1, stage.disk.recordsWritten)
            val record = Json.parseToJsonElement(stage.record.readText()).jsonObject
            assertTrue(record.getValue("documents").jsonArray.any { it.jsonObject["title"] == JsonPrimitive("Revised") })
        }
    }

    @Test fun eraseCancelsRead() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val files = Held()
            val opened = CompletableDeferred<Unit>()
            val stopped = CompletableDeferred<Unit>()
            line.agreeLabs()
            val runner = UploadRunner(this, store, store.opened().seen, files, line) { _, _, _ ->
                opened.complete(Unit)
                try { awaitCancellation() } finally { stopped.complete(Unit) }
            }
            runner.pick()
            opened.await()
            val seen = checkNotNull(store.open).seen
            val at = store.eraser.generation.value
            store.erases()
            stopped.await()
            files.closed.await()
            assertSame(Upload.Closed, runner.state.value)
            assertFalse(store.uploadConsent(seen, at) { line.agreeLabs() })
            assertFalse(line.labsAgreed())
        }
    }
}
