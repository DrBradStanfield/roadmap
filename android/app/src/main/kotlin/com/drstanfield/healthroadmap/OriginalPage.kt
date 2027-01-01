package com.drstanfield.healthroadmap

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.webkit.MimeTypeMap
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.drstanfield.healthroadmap.ui.phoneWord
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.math.roundToInt

internal fun File.internalPreview() = extension == "pdf" ||
    MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)?.startsWith("image/") == true

internal fun pageSize(width: Int, height: Int, screen: Int): IntSize {
    require(width > 0 && height > 0 && screen > 0)
    val ratio = minOf(screen.toDouble() / width, 4096.0 / maxOf(width, height))
    return IntSize((width * ratio).roundToInt().coerceAtLeast(1), (height * ratio).roundToInt().coerceAtLeast(1))
}

private fun File.renderer(): PdfRenderer {
    val descriptor = ParcelFileDescriptor.open(this, ParcelFileDescriptor.MODE_READ_ONLY)
    return try {
        PdfRenderer(descriptor)
    } catch (error: Throwable) {
        descriptor.close()
        throw error
    }
}

private fun File.picture(screen: Int) = ImageDecoder.decodeBitmap(ImageDecoder.createSource(this)) { decoder, info, _ ->
    val size = pageSize(info.size.width, info.size.height, minOf(screen, info.size.width))
    decoder.setTargetSize(size.width, size.height)
}

private fun PdfRenderer.draw(index: Int, screen: Int) = openPage(index).use { page ->
    val size = pageSize(page.width, page.height, screen)
    Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888).also {
        it.eraseColor(android.graphics.Color.WHITE)
        page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
    }
}

@Composable
internal fun OriginalPage(file: File, share: String, close: () -> Unit, failed: () -> Unit) {
    val context = LocalContext.current
    Dialog(close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(close) { Text(phoneWord("common.done")) }
                    TextButton({
                        runCatching { context.startActivity(Intent.createChooser(shareOriginal(context, file), null)) }
                            .onFailure { failed() }
                    }) { Text(share) }
                }
                Pages(file, failed)
            }
        }
    }
}

@Composable
private fun Pages(file: File, failed: () -> Unit) {
    val lock = remember(file) { Mutex() }
    val pdf by produceState<PdfRenderer?>(null, file) {
        if (file.extension != "pdf") return@produceState
        runCatching {
            withContext(Dispatchers.IO) {
                val renderer = file.renderer()
                try {
                    check(renderer.pageCount > 0)
                    withContext(Dispatchers.Main) {
                        value = renderer
                        awaitCancellation()
                    }
                } finally {
                    withContext(NonCancellable) { lock.withLock { renderer.close() } }
                }
            }
        }.onFailure {
            ensureActive()
            failed()
        }
    }
    val pages = if (file.extension == "pdf") pdf?.pageCount ?: return else 1
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = constraints.maxWidth
        if (width > 0) LazyColumn(Modifier.fillMaxSize().testTag("original.pages"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(pages) { index ->
                val bitmap by produceState<Bitmap?>(null, file, index, width) {
                    value = runCatching {
                        withContext(Dispatchers.IO) {
                            lock.withLock { pdf?.draw(index, width) ?: file.picture(width) }
                        }
                    }.getOrElse { ensureActive(); failed(); null }
                }
                val page = bitmap
                if (page == null) Spacer(Modifier.fillMaxWidth().aspectRatio(.75f))
                else ZoomPage(page, index)
            }
        }
    }
}

@Composable
private fun ZoomPage(bitmap: Bitmap, index: Int) {
    var scale by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val zoom = rememberTransformableState { factor, delta, _ ->
        scale = (scale * factor).coerceIn(1f, 4f)
        val x = size.width * (scale - 1) / 2
        val y = size.height * (scale - 1) / 2
        pan = Offset((pan.x + delta.x).coerceIn(-x, x), (pan.y + delta.y).coerceIn(-y, y))
    }
    Image(bitmap.asImageBitmap(), null, Modifier.fillMaxWidth().aspectRatio(bitmap.width.toFloat() / bitmap.height)
        .testTag("original.$index").onSizeChanged { size = it }.clipToBounds()
        .transformable(zoom, canPan = { scale > 1f })
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
            translationX = pan.x
            translationY = pan.y
        })
}
