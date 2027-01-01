package com.drstanfield.healthroadmap.upload

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import com.drstanfield.healthroadmap.bridge.UploadVerdict
import kotlinx.serialization.json.jsonArray
import android.util.Base64
import androidx.activity.result.ActivityResultLauncher
import androidx.core.app.ActivityOptionsCompat
import com.drstanfield.healthroadmap.chat.*
import com.drstanfield.healthroadmap.engine.appText
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.record.*
import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.jsonPrimitive
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

/** US-83 AC51 */
class CameraReportTest {
    private val app = instrumentation.targetContext.applicationContext as Application
    private val stage = StoreStage("camera").apply { record.writeText(StoreStage.sample) }
    private val line = ChatLine(
        ChatFiles(stage.folder), HardwareKey(), EducationPost(), ChatTable(appText("shared-chat.json")), { _, _ -> null },
    )

    @After fun leave() { stage.clear() }

    private fun camera(width: Int) = object : ActivityResultLauncher<Uri>() {
        override val contract = UploadPicks.camera
        override fun unregister() = Unit
        override fun launch(input: Uri, options: ActivityOptionsCompat?) {
            val bitmap = Bitmap.createBitmap(width, 40, Bitmap.Config.ARGB_8888)
            if (width > 1000) {
                val random = kotlin.random.Random(1)
                bitmap.setPixels(IntArray(width * 40) { random.nextInt() or -16777216 }, 0, width, 0, 0, width, 40)
            }
            checkNotNull(app.contentResolver.openOutputStream(input)).use {
                check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it))
            }
            bitmap.recycle()
        }
    }

    @Test fun steppedReportOwnsItsSourcesUS83AC51() = runBlocking<Unit> {
        val store = stage.store()
        store.opened()
        UploadCache(app, FileRules(checkNotNull(store.uploads.uploadRules()))).use { cache ->
            val pages = List(5) { Capture(cache).run { launch(camera(2000)); checkNotNull(result(true)) } }
            val sizes = mutableListOf<Long>()
            suspend fun fit(limit: Long) = cache.fit("scan.pdf", pages, line.uploadConsent.getValue("scanSteps").jsonArray) {
                sizes.add(it.length)
                if (it.length > limit) UploadVerdict.TOO_LARGE else UploadVerdict.KEEP
            }
            val failure = runCatching { fit(1) }.exceptionOrNull() as ReadFailure
            assertEquals("scanTooLarge", failure.reason)
            assertEquals(4, sizes.size)
            assertEquals(pages.sumOf { it.length }, sizes.first())
            assertTrue(sizes.last() < sizes.first())
            val limit = sizes.last()
            assertTrue(pages.all { it.length < limit })
            sizes.clear()
            val report = fit(limit)
            assertTrue(sizes.size > 1)
            assertEquals(report.scan.sumOf { it.length }, report.length)
            assertTrue(report.length <= limit)
            assertTrue(pages.all { it.file.exists() })
            report.forget()
            assertTrue((pages + report.scan).none { it.file.exists() })
        }
    }

    @Test fun oneSendInCaptureOrderAndOneSave() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            val seen = store.opened().seen
            line.agreeLabs()
            val rules = FileRules(checkNotNull(store.uploads.uploadRules()))
            val cache = UploadCache(app, rules)
            val widths = listOf(90, 60, 80)
            val pages = widths.map {
                val capture = Capture(cache)
                capture.launch(camera(it))
                checkNotNull(capture.result(true))
            }
            val report = cache.scan(line.uploadConsent.getValue("scanName").jsonPrimitive.content, pages)
            val files = PhoneUploads(cache, store.uploads, listOf(report))
            assertTrue(files.originals().isEmpty())
            val reads = mutableListOf<List<Int>>()
            val runner = UploadRunner(this, store, seen, files, line) { body, _, _ ->
                val rows = JSONArray(body.bytes().bufferedReader().use { it.readText() })
                reads.add(List(rows.length()) { index ->
                    val bytes = Base64.decode(rows.getJSONObject(index).getString("content"), Base64.DEFAULT)
                    val bitmap = checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
                    bitmap.width.also { bitmap.recycle() }
                })
                letterRead()
            }
            try {
                runner.pick()
                val review = runner.state.first { it is Upload.Running && it.view.save.enabled } as Upload.Running
                assertEquals(listOf(widths), reads)
                assertEquals(1, review.view.files.rows.size)
                runner.save(review)
                runner.state.first { it is Upload.Running && it.view.done != null }
                assertEquals(1, stage.disk.recordsWritten)
                assertTrue(pages.none { it.file.exists() })
            } finally {
                runner.close()
            }
        }
    }

    internal fun withPage(check: (UploadEntry) -> Unit) = runBlocking<Unit> {
        withTimeout(30_000) {
            val store = stage.store()
            store.opened()
            line.agreeLabs()
            val entry = UploadEntry(app, store, this, appText("shared-constants.json")) { line }
            entry.open()
            try {
                while (entry.door is Door.Busy) delay(10)
                entry.camera(camera(90))
                while (entry.door is Door.Busy) delay(10)
                entry.taken(entry.door as Door.Camera, true)
                while (entry.door is Door.Busy) delay(10)
                assertTrue(entry.door is Door.Pages)
                check(entry)
            } finally {
                entry.close()
            }
        }
    }

    @Test fun cancelAnotherThenCloseOrErase() = runBlocking<Unit> {
        withTimeout(60_000) {
            val store = stage.store()
            store.opened()
            line.agreeLabs()
            val entry = UploadEntry(app, store, this, appText("shared-constants.json")) { line }
            suspend fun settled(): Door {
                while (entry.door is Door.Busy) delay(10)
                return entry.door
            }
            for (erase in listOf(false, true)) {
                entry.open()
                assertSame(Door.Sources, settled())
                val visit = entry.key
                entry.camera(camera(80))
                val first = settled() as Door.Camera
                entry.taken(first, true)
                val pages = settled() as Door.Pages
                val busy = Door.Busy()
                for (from in listOf(first, pages)) {
                    assertSame(from, transition(busy, from))
                    assertSame(busy, transition(from, busy))
                    assertSame(Door.Changed, transition(from, Door.Changed))
                    assertSame(Door.Outside, transition(from, Door.Outside))
                    assertSame(Door.Outside, transition(Door.Outside, from))
                }
                assertTrue(first.cache.camera.delete())
                first.cache.camera.writeBytes(byteArrayOf())
                entry.camera(camera(90))
                val full = settled() as Door.Pages
                assertEquals(pages.pages, full.pages)
                assertEquals("pageFailed", full.message)
                assertTrue(first.cache.camera.delete())
                assertTrue(first.cache.camera.mkdir())
                entry.camera(camera(90))
                val broken = settled() as Door.Camera
                broken.cache.camera.listFiles()!!.single().writeBytes(byteArrayOf(1))
                entry.taken(broken, true)
                val recovered = settled() as Door.Pages
                assertEquals(pages.pages, recovered.pages)
                assertEquals("pageFailed", recovered.message)
                entry.review(recovered) { error("prepare") }
                val retry = settled() as Door.Pages
                assertEquals("failure", retry.message)
                assertEquals(recovered.pages, retry.pages)
                val ask = Door.Discard(recovered)
                for ((from, next, expected) in listOf(
                    Triple(broken, recovered, recovered), Triple(recovered, ask, ask), Triple(ask, recovered, recovered),
                    Triple(ask, Door.Outside, Door.Outside), Triple(Door.Outside, ask, Door.Outside),
                )) assertSame(expected, transition(from, next))
                entry.dismiss()
                assertTrue(entry.door is Door.Discard)
                entry.keep()
                assertSame(retry, entry.door)
                entry.camera(camera(90))
                val another = settled() as Door.Camera
                entry.taken(another, false)
                assertEquals(pages.pages, (settled() as Door.Pages).pages)
                assertTrue(pages.pages.single().file.exists())
                if (erase) store.erases() else entry.close()
                visit.join()
                assertFalse(first.cache.root.exists())
                assertFalse(first.cache.camera.exists())
                entry.taken(first, true)
                assertTrue(entry.door == Door.Outside || entry.door == Door.Changed)
            }
        }
    }

    @Test fun stoppedBetweenPages() {
        val held = File(app.cacheDir, "uploads")
        val shots = File(app.cacheDir, "upload-camera")
        sweepUploads(app)
        assertTrue(app.startStopped(0, StoppedSave.CAMERA).await(60, TimeUnit.SECONDS))
        assertTrue(held.walkTopDown().any { it.isFile })
        assertTrue(shots.walkTopDown().any { it.isFile })
        sweepUploads(app)
        assertFalse(held.exists())
        assertFalse(shots.exists())
    }
}
