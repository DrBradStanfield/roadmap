package com.drstanfield.healthroadmap

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.drstanfield.healthroadmap.engine.filled
import com.drstanfield.healthroadmap.ui.phoneWord
import java.io.File
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.math.abs
import kotlin.math.sqrt

internal fun pageSize(width: Int, height: Int, screen: Int, scale: Float = 1f): IntSize {
    require(width > 0 && height > 0 && screen > 0)
    val pixels = if (scale > 1f) 8_000_000 else 4_000_000
    val ratio = minOf(screen.toDouble() * scale / width, sqrt(pixels.toDouble() / width / height))
    return IntSize((width * ratio).toInt().coerceIn(1, pixels), (height * ratio).toInt().coerceIn(1, pixels))
}

internal sealed interface OpenedFile {
    data object Opening : OpenedFile
    class Open(val count: Int, val draw: (Int, Int, Float) -> Bitmap, val close: () -> Unit) : OpenedFile
    data object Failed : OpenedFile
    data object Closed : OpenedFile
}

internal fun transition(from: OpenedFile, next: OpenedFile) =
    if (from == OpenedFile.Opening || next == OpenedFile.Closed) next else from

private fun File.openPages(): OpenedFile.Open {
    if (extension != "pdf") return OpenedFile.Open(1, { _, screen, scale ->
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(this)) { decoder, info, _ ->
            val size = pageSize(info.size.width, info.size.height, screen, scale)
            if (size.width < info.size.width || size.height < info.size.height) decoder.setTargetSize(size.width, size.height)
        }
    }, {})
    val descriptor = ParcelFileDescriptor.open(this, ParcelFileDescriptor.MODE_READ_ONLY)
    val pdf = try {
        PdfRenderer(descriptor)
    } catch (error: Throwable) {
        descriptor.close()
        throw error
    }
    return try {
        val count = pdf.pageCount
        check(count > 0)
        OpenedFile.Open(count, { index, screen, scale ->
            pdf.openPage(index).use { page ->
                val size = pageSize(page.width, page.height, screen, scale)
                Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888).also {
                    it.eraseColor(android.graphics.Color.WHITE)
                    page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                }
            }
        }, pdf::close)
    } catch (error: Throwable) {
        pdf.close()
        throw error
    }
}

internal class PageReader {
    private val lock = Mutex()
    var state by mutableStateOf<OpenedFile>(OpenedFile.Opening)
        private set

    suspend fun read(file: File): Unit = withContext(Dispatchers.IO) {
        try {
            lock.withLock {
                state = transition(state, runCatching { file.openPages() }.getOrDefault(OpenedFile.Failed))
            }
            awaitCancellation()
        } finally {
            withContext(NonCancellable) {
                lock.withLock {
                    val opened = state as? OpenedFile.Open
                    state = transition(state, OpenedFile.Closed)
                    opened?.close?.invoke()
                }
            }
        }
    }

    suspend fun draw(index: Int, width: Int, scale: Float) = withContext(Dispatchers.IO) {
        lock.withLock {
            val opened = state as? OpenedFile.Open ?: return@withLock null
            runCatching { opened.draw(index, width, scale) }
        }
    }
}

@Composable
internal fun OriginalPage(
    file: File, words: Map<String, String>, pages: LazyListState, close: () -> Unit, failed: () -> Unit, share: () -> Unit,
) {
    val reader = remember(file) { PageReader() }
    LaunchedEffect(reader) { reader.read(file) }
    Dialog(close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(close) { Text(phoneWord("common.done")) }
                    TextButton(share) { Text(words.getValue("share")) }
                }
                when (val state = reader.state) {
                    OpenedFile.Failed -> LaunchedEffect(reader) { failed() }
                    is OpenedFile.Open -> Pages(reader, state.count, pages, words) {
                        if (file.extension != "pdf") failed()
                    }
                    else -> Unit
                }
            }
        }
    }
}

private data class Zoom(val index: Int, val scale: Float = 1f, val pan: Offset = Offset.Zero)

@Composable
private fun Pages(reader: PageReader, count: Int, pages: LazyListState, words: Map<String, String>, unreadable: () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = constraints.maxWidth
        val zoom = remember(width) { mutableStateOf(Zoom(0)) }
        if (width > 0) LazyColumn(Modifier.fillMaxSize().testTag("original.pages"), pages, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(count) { index ->
                val label = words.getValue("page").filled("page" to (index + 1).toString(), "count" to count.toString())
                val resting by produceState<Result<Bitmap>?>(null, reader, index, width) { value = reader.draw(index, width, 1f) }
                val picture = resting
                when {
                    picture == null -> Spacer(Modifier.fillMaxWidth().aspectRatio(.75f))
                    picture.isFailure -> {
                        LaunchedEffect(reader) { unreadable() }
                        Text(words.getValue("failed"))
                    }
                    else -> ZoomPage(reader, picture.getOrThrow(), width, label, pages, index, zoom)
                }
            }
        }
    }
}

@Composable
private fun ZoomPage(
    reader: PageReader, bitmap: Bitmap, width: Int, label: String, pages: LazyListState, index: Int, focused: MutableState<Zoom>,
) {
    var size by remember { mutableStateOf(IntSize.Zero) }
    fun position() = focused.value.takeIf { it.index == index } ?: Zoom(index)
    val zoom = position()
    val gesture = rememberTransformableState { factor, delta, _ ->
        val current = position()
        val scale = (current.scale * factor).coerceIn(1f, 4f)
        val x = size.width * (scale - 1) / 2
        val y = size.height * (scale - 1) / 2
        val move = current.pan + delta
        val pan = Offset(move.x.coerceIn(-x, x), move.y.coerceIn(-y, y))
        focused.value = Zoom(index, scale, pan)
        if (factor == 1f && move.y != pan.y) pages.dispatchRawDelta(pan.y - move.y)
    }
    var target by remember(width) { mutableFloatStateOf(1f) }
    LaunchedEffect(gesture.isTransformInProgress, zoom.scale) {
        if (!gesture.isTransformInProgress) target = zoom.scale
    }
    val shown = if (target > 1f && zoom.scale > 1f) {
        val sharp by produceState<Bitmap?>(null, reader, width, target) {
            reader.draw(index, width, target)?.getOrNull()?.let { value = it }
        }
        sharp ?: bitmap
    } else bitmap
    Image(shown.asImageBitmap(), label, Modifier.fillMaxWidth().aspectRatio(bitmap.width.toFloat() / bitmap.height)
        .testTag("original.$index").onSizeChanged { size = it }.clipToBounds()
        .transformable(gesture, canPan = { delta ->
            zoom.scale > 1f && (abs(delta.x) > abs(delta.y) ||
                zoom.pan.y * delta.y <= 0 || abs(zoom.pan.y) < size.height * (zoom.scale - 1) / 2)
        })
        .graphicsLayer {
            scaleX = zoom.scale
            scaleY = zoom.scale
            translationX = zoom.pan.x
            translationY = zoom.pan.y
        })
}
