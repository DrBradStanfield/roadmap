package com.drstanfield.healthroadmap.record

import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.upload.Upload
import com.drstanfield.healthroadmap.upload.ReadFailure
import com.drstanfield.healthroadmap.bridge.UploadViewSection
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

    internal class Held : UploadFiles, UploadFile {
        override val name = "a.pdf"
        override val type = "application/pdf"
        override val length = 1L
        override val picks = mapOf("f" to this)
        override fun originals() = picks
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

    /** US-83 AC20 */
    @Test fun onlyTheAcceptedFileReachesTheReader() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val held = Held()
            val seen = store.opened().seen
            fun listed(filename: String, size: Long) = object : UploadFile {
                override val name = filename
                override val type = "application/pdf"
                override val length = size
                override fun bytes(): Nothing = error("Listing only")
            }
            val cap = checkNotNull(store.uploads.uploadVerdicts("{}")).limits.fileBytes
            val files = object : UploadFiles by held {
                override val picks = mapOf(
                    "unknown" to listed("a.other", 1), "missing" to listed("b", 1),
                    "large" to listed("c.pdf", cap + 1), "f" to held,
                )
                override fun file(id: String) = held.also { assertEquals("f", id) }
            }
            line.agreeLabs()
            val started = CompletableDeferred<Unit>()
            val runner = UploadRunner(this, store, seen, files, line) { _, _, _ ->
                started.complete(Unit)
                awaitCancellation()
            }
            runner.pick()
            started.await()
            val rows = (runner.state.value as Upload.Running).view.files.rows.associateBy { it.fileId }
            assertEquals(4, rows.size)
            val notices = (runner.state.value as Upload.Running).view.notices.associate { it.fileId to it.line }
            assertTrue(notices.isEmpty())
            assertEquals(setOf("unknown", "missing", "large"), rows.filterValues { it.notFullyRead == true }.keys)
            assertEquals(rows.getValue("unknown").status, rows.getValue("missing").status)
            assertNotEquals(rows.getValue("unknown").status, rows.getValue("large").status)
            assertEquals(1, held.reads)
            runner.close()
        }
    }

    /** US-83 AC52 */
    @Test fun readerFailuresStayWithTheirFile() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val held = Held()
            val started = CompletableDeferred<Unit>()
            val release = java.util.concurrent.CountDownLatch(1)
            val files = object : UploadFiles by held {
                private var attempts = 0
                override val picks = listOf("empty", "locked", "long").associateWith { id ->
                    object : UploadFile by held {
                        override val name = "$id.pdf"
                        override fun bytes() = id.toByteArray().inputStream()
                        override val length = id.length.toLong()
                    }
                }
                override fun file(id: String): UploadFile {
                    if (id == "empty") {
                        if (++attempts == 1) throw ReadFailure(id)
                        started.complete(Unit)
                        release.await(10, java.util.concurrent.TimeUnit.SECONDS)
                    }
                    return picks.getValue(id)
                }
                override suspend fun convert(id: String): UploadFiles.Pages {
                    if (id == "locked") throw ReadFailure(id)
                    return UploadFiles.Pages(1, true)
                }
                override fun cutPages(id: String) = id == "long"
            }
            line.agreeLabs()
            val runner = UploadRunner(this, store, store.opened().seen, files, line) { _, _, _ -> letterRead() }
            try {
                runner.pick()
                val review = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
                val failed = review.view.sections.filterIsInstance<UploadViewSection.Failed>().single().rows
                val messages = failed.associate { it.name to it.line }
                fun word(key: String) = line.uploadConsent.getValue(key).jsonPrimitive.content
                assertEquals(mapOf("empty.pdf" to word("empty"), "locked.pdf" to word("locked")), messages)
                assertTrue(review.view.notices.any { it.name == "long.pdf" && it.line == word("tooManyPages") })
                runner.retry("empty")
                started.await()
                val row = (runner.state.value as Upload.Running).view.files.rows.single { it.fileId == "empty" }
                assertNotEquals(word("empty"), row.status)
                assertEquals(false, row.notFullyRead)
            } finally {
                release.countDown()
                runner.close()
            }
        }
    }

    @Test fun oneLetterOneWrite() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val files = Held()
            val runner = UploadRunner(this, store, store.opened().seen, files, line) { _, _, _ ->
                letterRead()
            }
            runner.pick()
            runner.state.first { it is Upload.Running && it.view.phase == "consent" }
            assertEquals(0, files.reads)
            runner.agree()
            val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
            assertTrue(shown.bodies.getValue("f").contentMd.contains("Plan"))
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

    /** US-83 AC20 */
    @Test fun unconfirmedPhoneWriteEndsWithoutOfferingAnotherSave() = uncertainWrite { folderSyncFails = true }

    @Test fun throwAfterTheWriteCannotSayItFailed() = uncertainWrite { throwsAfterRecord = true }

    private fun uncertainWrite(fail: CountingDisk.() -> Unit) = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val files = Held()
            line.agreeLabs()
            val runner = UploadRunner(this, store, store.opened().seen, files, line) { _, _, _ -> letterRead() }
            runner.pick()
            val shown = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
            stage.disk.fail()
            runner.save(shown)
            files.closed.await()
            assertSame(Upload.NotConfirmed, runner.state.value)
            runner.save(shown)
            assertEquals(1, stage.disk.recordsWritten)
        }
    }

    /** US-83 AC20 */
    @Test fun withdrawDuringReadCancelsAndRejectsAnotherSend() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val files = Held()
            val opened = CompletableDeferred<Unit>()
            val stopped = CompletableDeferred<Unit>()
            line.agreeLabs()
            var sends = 0
            val runner = UploadRunner(this, store, store.opened().seen, files, line) { _, _, _ ->
                sends++
                opened.complete(Unit)
                try { awaitCancellation() } finally { stopped.complete(Unit) }
            }
            runner.pick()
            opened.await()
            assertTrue(runner.withdraw())
            runner.retry("all")
            stopped.await()
            files.closed.await()
            assertEquals(1, sends)
            assertFalse(line.labsAgreed())
            assertSame(Upload.Closed, runner.state.value)
        }
    }

    /** US-83 AC20 */
    @Test fun eraseCallbackClearsConsentWithoutALocalErase() = runBlocking<Unit> {
        val store = stage.store()
        store.opened()
        line.agreeLabs()
        assertTrue(store.clearPreferences())
        assertFalse(line.labsAgreed())
        assertTrue(store.clearPreferences())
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

internal fun letterRead() = buildJsonObject {
    put("type", "streamEnded")
    put("now", "2026-11-02T00:00:00.000Z")
    put("line", """{"status":200,"body":{"success":true,"data":{"classification":"clinic_letter","reportDate":null,"values":[],"additionalValues":[],"unrecognized":[],"document":{"classification":"clinic_letter","title":"Letter","documentDate":"2026-01-01","contentMarkdown":"## Plan","metadata":{}}}}}""")
}
