@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.figures

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.tan
import kotlinx.serialization.Contextual
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator

/** Takes a shape as it stands at one moment, in frame units. It makes no object for a point, because a drawing calls it for every frame. */
interface Pen {
    fun move(x: Double, y: Double)
    fun line(x: Double, y: Double)
    fun quad(cx: Double, cy: Double, x: Double, y: Double)
    fun cubic(ax: Double, ay: Double, bx: Double, by: Double, x: Double, y: Double)
    fun close()
    fun ellipse(x: Double, y: Double, rx: Double, ry: Double)
    fun rect(x: Double, y: Double, width: Double, height: Double, radius: Double)
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface Shape {
    fun draw(t: Double, pen: Pen)

    @Serializable
    @SerialName("path")
    class Path(@Contextual private val start: Spot, private val segments: List<Segment>, private val closed: Boolean) : Shape {
        init {
            require(segments.size <= 512)
        }

        override fun draw(t: Double, pen: Pen) {
            pen.move(start.x(t), start.y(t))
            for (segment in segments) segment.draw(t, pen)
            if (closed) pen.close()
        }
    }

    @Serializable
    @SerialName("ellipse")
    class Ellipse(@Contextual private val center: Spot, private val rx: Double, private val ry: Double) : Shape {
        init {
            require(rx > 0 && ry > 0)
        }

        override fun draw(t: Double, pen: Pen) = pen.ellipse(center.x(t), center.y(t), rx, ry)
    }

    /** Stroked only. */
    @Serializable
    @SerialName("line")
    class Line(@Contextual private val from: Spot, @Contextual private val to: Spot) : Shape {
        override fun draw(t: Double, pen: Pen) {
            pen.move(from.x(t), from.y(t))
            pen.line(to.x(t), to.y(t))
        }
    }

    /** From one corner to the other. With no width or no height it draws nothing. */
    @Serializable
    @SerialName("rect")
    class Rect(@Contextual private val from: Spot, @Contextual private val to: Spot, private val radius: Double) : Shape {
        init {
            require(radius > 0)
        }

        override fun draw(t: Double, pen: Pen) {
            val width = abs(to.x(t) - from.x(t))
            val height = abs(to.y(t) - from.y(t))
            if (width > 0 && height > 0) pen.rect(min(from.x(t), to.x(t)), min(from.y(t), to.y(t)), width, height, minOf(radius, width / 2, height / 2))
        }
    }
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface Segment {
    fun draw(t: Double, pen: Pen)

    @Serializable
    @SerialName("line")
    class Line(@Contextual private val to: Spot) : Segment {
        override fun draw(t: Double, pen: Pen) = pen.line(to.x(t), to.y(t))
    }

    @Serializable
    @SerialName("quad")
    class Quad(@Contextual private val control: Spot, @Contextual private val to: Spot) : Segment {
        override fun draw(t: Double, pen: Pen) = pen.quad(control.x(t), control.y(t), to.x(t), to.y(t))
    }

    @Serializable
    @SerialName("cubic")
    class Cubic(@Contextual private val first: Spot, @Contextual private val second: Spot, @Contextual private val to: Spot) : Segment {
        override fun draw(t: Double, pen: Pen) = pen.cubic(first.x(t), first.y(t), second.x(t), second.y(t), to.x(t), to.y(t))
    }

    /** A line to the arc's start, then the arc, between two parametric angles in degrees. */
    @Serializable
    @SerialName("arc")
    class Arc(@Contextual private val center: Spot, private val rx: Double, private val ry: Double, @Contextual private val from: Amount, @Contextual private val to: Amount) : Segment {
        init {
            require(rx > 0 && ry > 0)
        }

        override fun draw(t: Double, pen: Pen) = arc(pen, center.x(t), center.y(t), rx, ry, from.at(t), to.at(t))
    }
}

/** health-core's `arc.ts`: equal curves of at most a quarter turn each, and never more than 16. */
internal fun arc(pen: Pen, x: Double, y: Double, rx: Double, ry: Double, from: Double, to: Double) {
    // Rounded to a billionth of a degree, so a quarter turn stays one curve.
    val sweep = round(abs(to - from) * 1e9) / 1e9
    val pieces = ceil(sweep / 90).coerceIn(1.0, 16.0).toInt()
    val step = Math.toRadians((to - from) / pieces)
    val handle = 4.0 / 3 * tan(step / 4)
    val start = Math.toRadians(from)
    pen.line(x + rx * cos(start), y + ry * sin(start))
    for (piece in 0 until pieces) {
        val a = start + piece * step
        val b = a + step
        pen.cubic(
            x + rx * (cos(a) - handle * sin(a)), y + ry * (sin(a) + handle * cos(a)),
            x + rx * (cos(b) + handle * sin(b)), y + ry * (sin(b) - handle * cos(b)),
            x + rx * cos(b), y + ry * sin(b),
        )
    }
}
