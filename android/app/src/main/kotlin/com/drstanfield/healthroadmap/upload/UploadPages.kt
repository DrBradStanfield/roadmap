package com.drstanfield.healthroadmap.upload

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import com.drstanfield.healthroadmap.bridge.UploadLimits
import com.drstanfield.healthroadmap.entry.Unprinted
import java.io.File
import com.drstanfield.healthroadmap.bridge.UploadVerdict
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import java.util.Locale
import kotlin.math.roundToInt

internal class Pages(val files: List<HeldFile>, val truncated: Boolean, val total: Int = files.size) : Unprinted()

internal fun dimensions(width: Int, height: Int, side: Int, scale: Double): Pair<Int, Int> {
    require(width > 0 && height > 0 && side > 0 && scale > 0)
    val factor = minOf(scale, side.toDouble() / maxOf(width, height))
    return maxOf(1, (width * factor).roundToInt()) to maxOf(1, (height * factor).roundToInt())
}

internal fun cutPage(text: String, limit: Int): String {
    if (text.length <= limit) return text
    val line = text.lastIndexOf('\n', limit)
    if (line > 0) return text.take(line)
    val space = (limit downTo 1).firstOrNull { text[it].isWhitespace() || text[it] == '\uFEFF' }
    if (space != null) return text.take(space)
    var end = limit
    while (end > 0 && text[end - 1] in "0123456789.," && text[end] in "0123456789.,") end--
    if (end > 0 && text[end - 1].isHighSurrogate()) end--
    return text.take(end)
}

private val raster = Any()

internal class PageWriteFailure : ReadFailure("unreadable")

private inline fun writePage(write: () -> Unit) {
    try {
        write()
    } catch (_: Exception) {
        throw PageWriteFailure()
    }
}

private fun Bitmap.jpeg(target: File, limits: UploadLimits) {
    val quality = (checkNotNull(limits.pdfJpegQuality) * 100).roundToInt()
    writePage { target.outputStream().use { check(compress(Bitmap.CompressFormat.JPEG, quality, it)) } }
    if (target.length() > limits.fileBytes) throw ReadFailure("tooLarge")
}

private fun redraw(source: ImageDecoder.Source, target: File, rules: FileRules, step: JsonArray? = null) {
    val side = step?.first()?.jsonPrimitive?.int ?: checkNotNull(rules.limits.photoPx).toInt()
    // ImageDecoder applies EXIF orientation, including mirrored orientations.
    val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
        check(info.mimeType.replace("image/heif", "image/heic") in rules.types.values)
        val (w, h) = dimensions(info.size.width, info.size.height, side, 1.0)
        decoder.setTargetSize(w, h)
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    try {
        bitmap.jpeg(target, if (step == null) rules.limits else rules.limits.copy(pdfJpegQuality = step.last().jsonPrimitive.double))
    } finally {
        bitmap.recycle()
    }
}

internal fun UploadCache.photo(uri: Uri): HeldFile = synchronized(raster) {
    try {
        hold("Photo.jpg", "image/jpeg", false) { file ->
            check(uri.scheme == "content")
            redraw(ImageDecoder.createSource(context.contentResolver, uri), file, rules)
        }
    } catch (failure: ReadFailure) {
        if (Thread.currentThread().isInterrupted) throw failure
        HeldFile("Photo.jpg", "image/jpeg", File(root.child(), "source"), false)
    }
}

internal fun UploadCache.scan(name: String, pages: List<HeldFile>): HeldFile {
    check(pages.isNotEmpty() && pages.size <= checkNotNull(rules.limits.pdfPages))
    return HeldFile(name, rules.type(name), File(root.child(), "source"), false, pages.sumOf { it.length }, pages)
}

internal suspend fun UploadCache.fit(
    name: String, pages: List<HeldFile>, steps: JsonArray, verdict: suspend (HeldFile) -> UploadVerdict,
): HeldFile {
    var report = scan(name, pages)
    val remaining = steps.iterator()
    while (verdict(report) == UploadVerdict.TOO_LARGE) {
        if (report.scan !== pages) report.forget()
        if (!remaining.hasNext()) throw ReadFailure("scanTooLarge")
        val step = remaining.next().jsonArray
        report = runInterruptible(Dispatchers.IO) {
            scan(name, pages.map { page ->
                hold(page.name, page.type, false) {
                    redraw(ImageDecoder.createSource(page.file), it, rules, step)
                }
            })
        }
    }
    if (report.scan === pages) return report
    return HeldFile(name, report.type, report.file, false, report.length, report.scan, sources = pages)
}

internal fun HeldFile.convert(rules: FileRules, render: (ParcelFileDescriptor) -> PdfRenderer = ::PdfRenderer): Pages = synchronized(raster) {
    reading {
        if (scan.isNotEmpty()) return Pages(scan, false)
        if (!original && type == "image/jpeg") return Pages(listOf(this), false)
        val folder = File(file.parentFile, "pages")
        if (!folder.mkdir()) throw PageWriteFailure()
        try {
            if (type == "application/pdf") return pdf(folder, rules.limits, render)
            check(type.startsWith("image/"))
            val page = File(folder, "1")
            redraw(ImageDecoder.createSource(file), page, rules)
            Pages(listOf(HeldFile(name, "image/jpeg", page, false)), false)
        } catch (error: Throwable) {
            folder.deleteRecursively()
            throw error
        }
    }
}

private fun HeldFile.pdf(folder: File, limits: UploadLimits, render: (ParcelFileDescriptor) -> PdfRenderer): Pages {
    val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    val renderer = try {
        render(descriptor)
    } catch (error: Throwable) {
        descriptor.close()
        if (error is SecurityException) throw ReadFailure("locked")
        throw error
    }
    return renderer.use {
        val total = it.pageCount
        val count = minOf(total, checkNotNull(limits.pdfPages).toInt())
        if (count == 0) throw ReadFailure("empty")
        var truncated = count < total
        val pages = List(count) { index ->
            val target = File(folder, index.toString())
            renderer.openPage(index).use { page ->
                val text = page.reportText(limits)
                if (text == null) {
                    page.draw(target, limits)
                    HeldFile(name, "image/jpeg", target, false)
                } else {
                    val label = "[Page ${index + 1}/$total]\n"
                    val kept = cutPage(text, checkNotNull(limits.textPageChars).toInt() - label.length)
                    if (kept.length < text.length) truncated = true
                    writePage { target.writeText(label + kept) }
                    HeldFile(name, "text/plain", target, false)
                }
            }
        }
        Pages(pages, truncated, total)
    }
}

private fun PdfRenderer.Page.reportText(limits: UploadLimits): String? {
    if (Build.VERSION.SDK_INT < 35) return null
    val text = try {
        textContents.joinToString(" ") { it.text }.trim()
    } catch (_: UnsupportedOperationException) {
        return null
    }
    val chars = android.icu.text.BreakIterator.getCharacterInstance(Locale.ROOT)
    chars.setText(text)
    repeat(checkNotNull(limits.textPageThreshold).toInt() + 1) {
        if (chars.next() == android.icu.text.BreakIterator.DONE) return null
    }
    return text
}

private fun PdfRenderer.Page.draw(target: File, limits: UploadLimits) {
    val side = minOf(checkNotNull(limits.photoPx), checkNotNull(limits.pdfMaxRenderSide))
    val (w, h) = dimensions(width, height, side.toInt(), checkNotNull(limits.pdfRenderScale))
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    try {
        bitmap.eraseColor(Color.WHITE)
        render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        bitmap.jpeg(target, limits)
    } finally {
        bitmap.recycle()
    }
}
