package com.drstanfield.healthroadmap.upload

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import androidx.activity.result.ActivityResultLauncher
import androidx.core.app.ActivityOptionsCompat
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.UploadVerdict
import com.drstanfield.healthroadmap.bridge.UploadFlags
import com.drstanfield.healthroadmap.chat.InboxRequest
import com.drstanfield.healthroadmap.chat.labFailure
import com.drstanfield.healthroadmap.engine.InboxRead
import com.drstanfield.healthroadmap.engine.inboxAnswer
import com.drstanfield.healthroadmap.record.letterRead
import kotlinx.serialization.json.Json
import com.drstanfield.healthroadmap.engine.DoorAnswer
import com.drstanfield.healthroadmap.engine.EngineHost
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.valueOrNull
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class UploadFilesTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private fun verdicts(paths: List<String>) = runBlocking {
        EngineHost.open(context.assets).use { host ->
            val request = JSONObject().put("zipMembers", JSONArray(paths))
            val result = host.call(EngineDoor.UPLOAD_VERDICTS_JSON, listOf(request.toString()))
            (result.valueOrNull() as DoorAnswer.Text).text
        }
    }
    private val answer = verdicts(emptyList())
    private val rules = FileRules(answer)
    private val files = UploadCache(context, rules)

    @After fun clean() = files.close()

    private class Camera(val take: (Uri) -> Unit) : ActivityResultLauncher<Uri>() {
        override val contract = UploadPicks.camera
        override fun unregister() = Unit
        override fun launch(input: Uri, options: ActivityOptionsCompat?) = take(input)
    }

    /** US-83 AC20 */
    @Test fun mixedPickKeepsListingsAndBoundsUnknownSizes() {
        val limits = JSONObject(answer)
        limits.getJSONObject("limits").put("fileBytes", 2).put("folderBytes", 2)
        UploadCache(context, FileRules(limits.toString())).use { cache ->
            val failure = assertThrows(ReadFailure::class.java) {
                cache.readAll(listOf("a.pdf", "b.pdf")) { name ->
                    cache.document(name, 2, { null }) { byteArrayOf(1, 2).inputStream() }
                }
            }
            assertEquals("selectionTooLarge", failure.reason)
            val picked = cache.readAll(listOf("a.other", "b", "c.pdf", "d.pdf", "e.pdf")) { name ->
                val length = when (name) {
                    "c.pdf" -> 99L
                    "d.pdf" -> 0L
                    else -> 2L
                }
                cache.document(name, length, { "application/octet-stream" }) {
                    check(name == "d.pdf" || name == "e.pdf")
                    ByteArray(if (name == "d.pdf") 4 else 2).inputStream()
                }
            }
            assertEquals(listOf("a.other", "b", "c.pdf", "d.pdf", "e.pdf"), picked.map { it.name })
            assertEquals("application/octet-stream", picked[1].type)
            val zip = cache.document("archive", rules.zipBytes + 1, { "application/zip" }) { error("Too large") }
            assertEquals("application/zip", zip.type)
            assertEquals(rules.zipBytes + 1, zip.length)
            assertFalse(zip.file.exists())
            assertEquals(listOf(2L, 2L, 99L, 3L, 2L), picked.map { it.length })
            assertTrue(picked.take(4).none { it.file.exists() })
            assertEquals(2L, picked.last().stream().use { it.readBytes().size.toLong() })
        }
    }

    /** US-83 AC17, AC20 */
    @Test fun unreadablePicksLeaveTheNextFileAlone() {
        lateinit var photo: Uri
        val capture = Capture(files)
        capture.launch(Camera { uri ->
            checkNotNull(context.contentResolver.openOutputStream(uri)).use { it.write(byteArrayOf(1)) }
            photo = uri
        })
        val picked = files.readAll(listOf("empty.pdf", "gone.pdf", "photo", "missing", "good.pdf")) { name ->
            if (name == "photo") files.photo(photo)
            else if (name == "missing") files.document(Uri.parse("content://invalid/missing"))
            else files.document(name, 0, { null }) {
                when (name) {
                    "empty.pdf" -> byteArrayOf().inputStream()
                    "gone.pdf" -> throw SecurityException()
                    else -> byteArrayOf(1).inputStream()
                }
            }
        }
        capture.close()
        assertEquals(listOf("empty.pdf", "gone.pdf", "Photo.jpg", "", "good.pdf"), picked.map { it.name })
        assertEquals("empty", assertThrows(ReadFailure::class.java) { picked.first().stream() }.reason)
        for (item in picked.take(4)) {
            assertEquals(0L, item.length)
            assertThrows(ReadFailure::class.java) { item.stream() }
        }
        assertEquals(1, picked.last().stream().use { it.read() })
    }

    /** US-83 AC4 */
    @Test fun previewIsSeparateFromCameraAndExport() {
        fun uri(authority: String, folder: String) = androidx.core.content.FileProvider.getUriForFile(
            context, context.packageName + "." + authority, java.io.File(context.cacheDir, "$folder/test.pdf"))
        val file = File(context.cacheDir, "originals/one/document.pdf")
        file.parentFile!!.mkdirs()
        try {
            file.writeBytes(byteArrayOf(1))
            val intent = com.drstanfield.healthroadmap.shareOriginal(context, file)
            assertEquals(Intent.ACTION_SEND, intent.action)
            assertEquals("application/pdf", intent.type)
            assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.flags)
            val uri = checkNotNull(intent.clipData?.getItemAt(0)?.uri)
            assertTrue(runCatching { context.contentResolver.openOutputStream(uri)?.close() }.isFailure)
            assertEquals(1, context.contentResolver.openInputStream(uri)?.use { it.read() })
        } finally {
            file.parentFile!!.deleteRecursively()
        }
        val folders = mapOf("original" to "originals", "capture" to "upload-camera", "export" to "exports")
        for ((authority, own) in folders) {
            assertEquals(context.packageName + "." + authority, uri(authority, own).authority)
            for (other in folders.values - own) assertTrue(runCatching { uri(authority, other) }.isFailure)
        }
    }

    @Test fun privateCameraAndPickers() {
        val picker = UploadPicks.documents.createIntent(context, UploadPicks.types(rules))
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, picker.action)
        assertTrue(picker.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))
        assertTrue(UploadPicks.photos.parseResult(0, null).isEmpty())
        val capture = Capture(files)
        capture.launch(Camera { uri ->
            val provider = context.packageManager.resolveContentProvider(checkNotNull(uri.authority), 0)
            assertFalse(checkNotNull(provider).exported)
            assertTrue(provider.grantUriPermissions)
            checkNotNull(context.contentResolver.openOutputStream(uri)).use {
                val bitmap = Bitmap.createBitmap(80, 40, Bitmap.Config.ARGB_8888)
                check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it))
                bitmap.recycle()
            }
            ExifInterface(checkNotNull(files.camera.listFiles()).single().path).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_TRANSPOSE.toString())
                setAttribute(ExifInterface.TAG_IMAGE_DESCRIPTION, "discard")
                saveAttributes()
            }
            val document = files.document(uri)
            assertTrue(document.original)
            assertEquals("image/jpeg", document.type)
            document.forget()
        })
        val photo = checkNotNull(capture.result(true))
        assertFalse(photo.original)
        assertTrue(checkNotNull(files.camera.list()).isEmpty())
        val bitmap = photo.stream().use { checkNotNull(BitmapFactory.decodeStream(it)) }
        assertEquals(40, bitmap.width)
        assertEquals(80, bitmap.height)
        bitmap.recycle()
        assertNull(ExifInterface(photo.file.path).getAttribute(ExifInterface.TAG_IMAGE_DESCRIPTION))
        assertNull(capture.result(true))
    }

    @Test fun cancellationAndUnavailableCamera() {
        val capture = Capture(files)
        capture.launch(Camera {})
        assertNull(capture.result(false))
        assertThrows(ReadFailure::class.java) {
            Capture(files).launch(Camera { throw ActivityNotFoundException() })
        }
        assertTrue(checkNotNull(files.camera.list()).isEmpty())
        assertThrows(ReadFailure::class.java) { files.document(Uri.parse("content://invalid/missing")) }
    }

    @Test fun mixedPagesAndLifetime() = runBlocking<Unit> {
        val pdf = files.hold("test.pdf", "application/pdf", true) { file ->
            val doc = PdfDocument()
            try {
                repeat(3) { index ->
                    val page = doc.startPage(PdfDocument.PageInfo.Builder(700, 200, index + 1).create())
                    page.canvas.drawText("a".repeat(50 + index), 10f, 50f, Paint().apply { textSize = 12f })
                    doc.finishPage(page)
                }
                file.outputStream().use { doc.writeTo(it) }
            } finally {
                doc.close()
            }
        }
        val small = JSONObject(answer).apply { getJSONObject("limits").put("pdfPages", 2).put("textPageChars", 30) }
        val pages = pdf.convert(FileRules(small.toString()))
        assertTrue(pages.truncated)
        assertEquals(3, pages.total)
        assertEquals(2, pages.files.size)
        assertEquals("image/jpeg", pages.files.first().type)
        val next = pages.files.last()
        if (Build.VERSION.SDK_INT >= 35) {
            assertEquals("text/plain", next.type)
            val text = next.stream().bufferedReader().use { it.readText() }
            assertTrue(text.startsWith("[Page 2/3]\n"))
            assertEquals(30, text.length)
        } else assertEquals("image/jpeg", next.type)
        pdf.answer()
        assertThrows(ReadFailure::class.java) { next.stream() }
        assertTrue(pdf.digest().matches(Regex("sha256-[0-9a-f]{64}")))
        // US-83 AC52
        val locked = assertThrows(ReadFailure::class.java) { pdf.convert(rules) { throw SecurityException() } }
        assertEquals("locked", locked.reason)
        UploadCache(context, FileRules(small.toString())).use { cache ->
            EngineHost.open(context.assets).use { host ->
                val phone = PhoneUploads(cache, EngineClient(host, ""), listOf(pdf))
                val id = phone.picks.keys.single()
                assertFalse(phone.cutPages(id))
                phone.convert(id)
                assertTrue(phone.cutPages(id))
            }
        }
        pdf.forget()
        assertThrows(ReadFailure::class.java) { pdf.digest() }
    }

    /** US-83 AC41 */
    @Test fun inboxPagesStayInTheirCacheAndOnlyReadFieldsReachTheEngine() = runBlocking {
        val folder = File(files.root, "inbox")
        val bytes = java.io.ByteArrayOutputStream().also {
            val bitmap = Bitmap.createBitmap(20, 20, Bitmap.Config.ARGB_8888)
            assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
            bitmap.recycle()
        }.toByteArray()
        EngineHost.open(context.assets).use { host ->
            val client = EngineClient(host, "phone")
            val flags = UploadFlags(true, false, true)
            val request = InboxRequest(1234) { true }
            val read = InboxRead(context, folder, { client }, { null }) { cache, limit, pages, units, asked ->
                assertEquals(folder, cache.parentFile)
                assertEquals(cache, (pages as HeldFile).file.parentFile?.parentFile?.parentFile)
                assertEquals(1234L, limit.timeoutMs)
                assertEquals(flags, asked)
                assertEquals("si", units)
                val array = JSONArray(pages.bytes().bufferedReader().use { it.readText() })
                assertEquals("image/jpeg", array.getJSONObject(0).getString("mimeType"))
                letterRead()
            }
            val result = read.read("page.png", bytes, flags, request)
            assertEquals(setOf("line", "pages"), result.keys)
            assertEquals(letterRead()["line"], result["line"])
            assertEquals(Json.parseToJsonElement("""{"count":1,"truncated":false}"""), result["pages"])
            assertEquals(Json.parseToJsonElement("""{"failure":"unreadable"}"""), read.read("file.pdf", bytes, flags, request))
            val dropped = labFailure("dropped").inboxAnswer(null)
            val missing = InboxRead(context, folder, { error("rules unavailable") }, { "si" })
            assertEquals(dropped, missing.read("page.png", bytes, flags, request))
            val failed = InboxRead(context, folder, { client }, { "si" }) { _, _, _, _, _ -> throw ReadFailure("late") }
            assertEquals(dropped, failed.read("page.png", bytes, flags, request))
            val unreadable = Json.parseToJsonElement("""{"failure":"unreadable"}""")
            val limit = rules.limits.fileBytes.toInt()
            assertEquals(unreadable, read.read("page.png", bytes.copyOf(limit + 1), flags, request))
            assertEquals(unreadable, read.read("page.png", byteArrayOf(), flags, request))
            assertEquals(unreadable, read.read("page.unlisted", bytes, flags, request))
            assertTrue(checkNotNull(folder.list()).isEmpty())
            assertTrue(folder.delete())
            folder.writeText("occupied")
            assertEquals(dropped, read.read("page.png", bytes, flags, request))
            assertTrue(folder.delete())
        }
        val failure = labFailure("timeout").inboxAnswer(null)
        assertEquals(Json.parseToJsonElement("""{"status":null,"body":null,"contentType":null,"local":{"kind":"timeout"}}"""), failure)
        val refused = Json.parseToJsonElement("""{"type":"sendFailed","status":503,"body":"","contentType":null}""")
        assertEquals(Json.parseToJsonElement("""{"status":503,"body":"","contentType":null}"""),
            (refused as kotlinx.serialization.json.JsonObject).inboxAnswer(null))
    }

    /** US-83 AC41 */
    @Test fun noRoomForPagesIsNotADecodeFailure() {
        val source = files.hold("file.pdf", "application/pdf", true) { it.writeText("file") }
        File(source.file.parentFile, "pages").writeText("occupied")
        assertThrows(PageWriteFailure::class.java) { source.convert(rules) }
    }

    @Test fun brokenPdfAndInterruptedRead() {
        val bad = files.hold("test.pdf", "application/pdf", true) { it.writeText("broken") }
        val failure = assertThrows(ReadFailure::class.java) { bad.convert(rules) }
        assertEquals("unreadable", failure.reason)
        assertNull(failure.message)
        assertNull(failure.cause)
        assertThrows(ReadFailure::class.java) { files.hold("test", "", true) { throw OutOfMemoryError() } }
        Capture(files)
        files.close()
        assertFalse(files.camera.exists())
        assertFalse(bad.file.exists())
        assertThrows(ReadFailure::class.java) { files.hold("test", "", true) { it.writeText("late") } }
    }

    private fun zip(vararg paths: String, size: Int = 10) =
        files.hold("test.zip", "application/zip", false) { target ->
            ZipOutputStream(target.outputStream()).use { zip ->
                for (path in paths) {
                    zip.putNextEntry(ZipEntry(path))
                    zip.write(ByteArray(size))
                    zip.closeEntry()
                }
            }
        }

    @Test fun adapterListsBeforeReadingAndReleasesTheBody() = runBlocking<Unit> {
        EngineHost.open(context.assets).use { host ->
            val archive = zip(".hidden", "a.pdf", "other.zip")
            val photo = files.hold("photo.jpg", "image/jpeg", false) { it.writeText("page") }
            val held = PhoneUploads(files, EngineClient(host, ""), listOf(archive, photo))
            val ids = held.picks.keys.toList()
            val listing = held.list(ids.first())
            assertEquals(listOf(".hidden", "a.pdf", "other.zip"), listing.values.map { it.name })
            assertEquals(2, checkNotNull(files.root.list()).size)
            val member = listing.keys.elementAt(1)
            val source = held.file(member)
            assertEquals(10L, source.length)
            assertEquals(setOf(member), held.originals().keys)
            held.forget(member)
            assertTrue(held.originals().isEmpty())
            assertFalse(source.file.exists())
            val id = ids.last()
            assertEquals(1, held.convert(id).count)
            val body = held.pages(id)
            val page = JSONArray(body.file.readText()).getJSONObject(0)
            assertEquals("image", page.getString("type"))
            assertEquals("image/jpeg", page.getString("mimeType"))
            assertEquals("cGFnZQ==", page.getString("content"))
            held.dropPages(id)
            assertFalse(body.file.exists())
            assertFalse(photo.file.exists())
            held.close()
            assertFalse(files.root.exists())
        }
    }

    @Test fun requestedIndexOnlyAndDeclaredLimits() {
        val archive = Archive(zip(".a", "folder/b.pdf", "c.zip"), rules)
        val member = archive.checked(FileRules(verdicts(archive.names)).members).single()
        assertEquals(1, member.index)
        assertEquals(10L, member.read(files).length)
        assertThrows(ReadFailure::class.java) { Archive(zip("../a.pdf"), rules) }
        val bomb = zip("a.pdf", size = rules.limits.fileBytes.toInt() + 1)
        val failure = assertThrows(ReadFailure::class.java) { Archive(bomb, rules).checked(listOf(UploadVerdict.KEEP)) }
        assertEquals("tooLarge", failure.reason)
    }

    @Test fun memberCountAndAggregateBeforeInflation() {
        val source = zip("a.pdf", "b.pdf")
        val limits = JSONObject(answer)
        val both = List(2) { UploadVerdict.KEEP }
        limits.getJSONObject("limits").put("folderBytes", 19)
        assertThrows(ReadFailure::class.java) { Archive(source, FileRules(limits.toString())).checked(both) }
        limits.getJSONObject("limits").put("zipMembers", 1)
        assertEquals(1, Archive(source, FileRules(limits.toString())).checked(both).size)
    }

    @Test fun corruptCrcOrUnderstatedExpansion() {
        for (offset in listOf(16, 24)) {
            val held = zip("a.pdf")
            val bytes = held.file.readBytes()
            val directory = (0..bytes.size - 4).first {
                bytes[it] == 80.toByte() && bytes[it + 1] == 75.toByte() && bytes[it + 2] == 1.toByte()
            }
            bytes[directory + offset] = (bytes[directory + offset] - 1).toByte()
            held.file.writeBytes(bytes)
            assertThrows(ReadFailure::class.java) {
                Archive(held, rules).checked(listOf(UploadVerdict.KEEP)).single().read(files)
            }
        }
    }

    @Test fun nextStartSweepsBothFolders() {
        val held = zip("a.pdf")
        Capture(files)
        sweepUploads(context)
        assertFalse(files.camera.exists())
        assertFalse(held.file.exists())
    }
}
