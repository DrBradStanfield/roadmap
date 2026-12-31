package com.drstanfield.healthroadmap.figures

import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Paints one figure at one size. The paints and gradients are made here, once, so a frame makes nothing but its outlines.
 * Outlines are in pixels: in frame units a small corner would flatten, and a trimmed line would be measured too coarsely.
 */
class FigurePainter(private val figure: Figure, private val width: Float, private val height: Float, density: Float, private val shade: Shade) {
    private val scale = min(height.toDouble(), width / figure.scene.aspect)
    private val left = (width - scale * figure.scene.aspect) / 2
    private val top = (height - scale) / 2
    private val floor = figure.minimumStroke * density / scale
    private val fills = figure.scene.layers.map { layer -> layer.fill?.let(::paint) }
    private val strokes = figure.scene.layers.map { layer -> layer.stroke?.let(::paint) }

    /** Null where a layer paints more than once, so its parts must fade as one. */
    private val alone = figure.scene.layers.mapIndexed { index, layer -> listOfNotNull(fills[index], strokes[index]).singleOrNull()?.takeIf { layer.shapes.size == 1 }?.let(::Alone) }

    private val outline = PixelPen(Path())
    private val clip = PixelPen(Path())
    private val part = Path()
    private val measure = PathMeasure()
    private val placed = DoubleArray(6)
    private val cells = FloatArray(9)
    private val matrix = Matrix()

    /** `t` is how far through its play the figure is, from 0 to 1. */
    fun draw(canvas: Canvas, t: Double) = figure.scene.layers.forEachIndexed { index, layer ->
        val opacity = layer.opacity(t)
        if (opacity > 0) {
            val one = alone[index]
            one?.fade(opacity)
            val before = if (opacity < 1 && one == null) canvas.saveLayerAlpha(0f, 0f, width, height, (opacity * 255).toInt()) else canvas.save()
            draw(canvas, layer, fills[index], strokes[index], t)
            canvas.restoreToCount(before)
        }
    }

    private fun draw(canvas: Canvas, layer: Layer, fill: Paint?, stroke: Paint?, t: Double) {
        layer.transform?.let {
            it.at(t, placed)
            canvas.concat(inPixels())
        }
        layer.clip?.let { canvas.clipPath(clip.trace(it, t)) }
        val trim = layer.trim(t)
        for (shape in layer.shapes) {
            val path = outline.trace(shape, t)
            if (fill != null) canvas.drawPath(path, fill)
            if (stroke != null && trim > 0) canvas.drawPath(if (trim < 1) start(path, trim) else path, stroke)
        }
    }

    private fun start(path: Path, trim: Double): Path {
        measure.setPath(path, false)
        part.rewind()
        measure.getSegment(0f, (measure.length * trim).toFloat(), part, true)
        return part
    }

    /** The layer's own placing is in frame units. */
    private fun inPixels(): Matrix {
        val (a, b, c, d) = placed
        cells[Matrix.MSCALE_X] = a.toFloat()
        cells[Matrix.MSKEW_X] = c.toFloat()
        cells[Matrix.MTRANS_X] = (placed[4] * scale + left - a * left - c * top).toFloat()
        cells[Matrix.MSKEW_Y] = b.toFloat()
        cells[Matrix.MSCALE_Y] = d.toFloat()
        cells[Matrix.MTRANS_Y] = (placed[5] * scale + top - b * left - d * top).toFloat()
        cells[Matrix.MPERSP_2] = 1f
        return matrix.apply { setValues(cells) }
    }

    private fun x(frame: Double) = (left + frame * scale).toFloat()
    private fun y(frame: Double) = (top + frame * scale).toFloat()

    private fun paint(stroke: Stroke) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = figure.colour(stroke.colour, shade).toArgb()
        strokeWidth = (stroke.width(floor, figure.weight(shade)) * scale).toFloat()
        strokeCap = if (stroke.round) Paint.Cap.ROUND else Paint.Cap.BUTT
        strokeJoin = if (stroke.round) Paint.Join.ROUND else Paint.Join.MITER
        strokeMiter = figure.miterLimit?.toFloat() ?: IPHONE_MITER
    }

    private fun paint(fill: Fill) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        when (fill) {
            is Fill.Flat -> color = figure.colour(fill.colour, shade).toArgb()
            is Fill.Linear -> shader = LinearGradient(x(fill.from[0]), y(fill.from[1]), x(fill.to[0]), y(fill.to[1]), fill.colours(), fill.places(), Shader.TileMode.CLAMP)
            is Fill.Radial -> shader = RadialGradient(x(fill.center[0]), y(fill.center[1]), (fill.radius * scale).toFloat(), fill.colours(), fill.places(), Shader.TileMode.CLAMP)
        }
    }

    private fun Fill.Gradient.colours() = IntArray(stops.size) { stops[it].run { figure.colour(colour, shade).fade(opacity).toArgb() } }
    private fun Fill.Gradient.places() = FloatArray(stops.size) { stops[it].at.toFloat() }

    /** A layer's only paint, which fades by itself: a layer of the whole canvas costs far more. */
    private class Alone(private val paint: Paint) {
        private val full = paint.alpha

        fun fade(opacity: Double) {
            paint.alpha = (full * opacity).roundToInt()
        }
    }

    private inner class PixelPen(private val path: Path) : Pen {
        fun trace(shape: Shape, t: Double): Path {
            path.rewind()
            shape.draw(t, this)
            return path
        }

        override fun move(x: Double, y: Double) = path.moveTo(x(x), y(y))
        override fun line(x: Double, y: Double) = path.lineTo(x(x), y(y))
        override fun quad(cx: Double, cy: Double, x: Double, y: Double) = path.quadTo(x(cx), y(cy), x(x), y(y))
        override fun cubic(ax: Double, ay: Double, bx: Double, by: Double, x: Double, y: Double) = path.cubicTo(x(ax), y(ay), x(bx), y(by), x(x), y(y))
        override fun close() = path.close()
        override fun ellipse(x: Double, y: Double, rx: Double, ry: Double) = path.addOval(x(x - rx), y(y - ry), x(x + rx), y(y + ry), Path.Direction.CW)
        override fun rect(x: Double, y: Double, width: Double, height: Double, radius: Double) =
            (radius * scale).toFloat().let { path.addRoundRect(x(x), y(y), x(x + width), y(y + height), it, it, Path.Direction.CW) }
    }

    private companion object {
        /** What an iPhone uses when none is given. Android's own is 4. */
        const val IPHONE_MITER = 10f
    }
}

fun Color.fade(opacity: Double): Color = copy(alpha = alpha * opacity.toFloat())
