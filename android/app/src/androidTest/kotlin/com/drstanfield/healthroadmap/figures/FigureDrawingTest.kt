package com.drstanfield.healthroadmap.figures

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.drstanfield.healthroadmap.bridge.FigureInkValues
import com.drstanfield.healthroadmap.bridge.LibraryFigureArt
import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.engine.testText
import com.drstanfield.healthroadmap.health.openSample
import kotlin.math.abs
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private val JsonElement.number get() = jsonPrimitive.double
private val JsonElement.word get() = jsonPrimitive.content
private fun JsonObject.numbers(key: String) = getValue(key).jsonArray.map { it.number }

/** US-77 AC38, on Android: every figure the engine holds, at the moments and line weights of health-core's `figure-command-cases.json`. */
class FigureDrawingTest {
    private val table = Json.parseToJsonElement(testText("figure-command-cases.json")).jsonObject
    private val width = table.getValue("width").number
    private val cases = table.getValue("cases").jsonArray.map { it.jsonObject }
    private val figures: Map<String, Figure> = runBlocking {
        openSample().use { sample ->
            checkNotNull(sample.health())
            LibraryFigureKey.KNOWN.associate { it.value to checkNotNull(sample.figure(it)) { "${it.value} does not draw" } }
        }
    }

    @Test
    fun everyLayerIsWhereHealthCoreSays() {
        assertEquals("a figure the table does not know", figures.keys, cases.map { it.getValue("figure").word }.toSet())
        for (case in cases) {
            val figure = figures.getValue(case.getValue("figure").word)
            val t = case.getValue("t").number
            val commands = case.getValue("commands").jsonArray.map { it.jsonObject }
            assertEquals(commands.size, figure.scene.layers.size)
            val floor = figure.minimumStroke / (width / figure.scene.aspect)
            for ((layer, wanted) in figure.scene.layers zip commands) {
                val why = "${case.getValue("figure").word} ${layer.name} at $t"
                val ours = tokens(layer, t, floor, case.getValue("weight").number)
                val theirs = tokens(wanted)
                assertEquals(why, theirs.size, ours.size)
                for ((a, b) in theirs zip ours) if (a is Double && b is Double) assertEquals(why, a, b, 1e-6) else assertEquals(why, a, b)
            }
        }
    }

    private fun tokens(layer: Layer, t: Double, floor: Double, weight: Double): List<Any> = buildList {
        add(layer.name)
        add(layer.opacity(t))
        layer.transform?.let { move ->
            add("matrix")
            addAll(DoubleArray(6).also { move.at(t, it) }.toList())
        }
        layer.clip?.let { clip -> add("clip"); addAll(tokens { clip.draw(t, it) }) }
        layer.shapes.forEach { shape ->
            when (shape) {
                is Shape.Path -> add("path")
                is Shape.Line -> add("line")
                else -> Unit
            }
            addAll(tokens { shape.draw(t, it) })
        }
        fun stops(fill: Fill.Gradient) = fill.stops.forEach { addAll(listOf(it.at, it.colour, it.opacity)) }
        when (val fill = layer.fill) {
            null -> Unit
            is Fill.Flat -> add(fill.colour)
            is Fill.Linear -> { add("linear"); addAll(fill.from + fill.to); stops(fill) }
            is Fill.Radial -> { add("radial"); addAll(fill.center + fill.radius); stops(fill) }
        }
        layer.stroke?.takeIf { layer.trim(t) > 0 }?.let { addAll(listOf("stroke", it.colour, it.width(floor, weight), it.round)) }
        add(layer.trim(t))
    }

    private fun tokens(command: JsonObject): List<Any> = buildList {
        fun steps(path: JsonElement) = path.jsonArray.forEach { step -> step.jsonArray.forEachIndexed { i, part -> add(if (i == 0) part.word else part.number) } }
        add(command.getValue("name").word)
        add(command.getValue("opacity").number)
        command["matrix"]?.let { add("matrix"); addAll(command.numbers("matrix")) }
        command["clip"]?.let { add("clip"); steps(it) }
        for (shape in command.getValue("shapes").jsonArray.map { it.jsonObject }) {
            val kind = shape.getValue("kind").word
            add(kind)
            when (kind) {
                "path" -> steps(shape.getValue("elements"))
                "ellipse" -> addAll(shape.numbers("center") + shape.getValue("rx").number + shape.getValue("ry").number)
                "line" -> { add("M"); addAll(shape.numbers("from")); add("L"); addAll(shape.numbers("to")) }
                else -> addAll(shape.numbers("origin") + shape.numbers("size") + shape.getValue("radius").number)
            }
        }
        when (val fill = command["fill"]) {
            null, is JsonArray -> Unit
            is JsonPrimitive -> add(fill.content)
            is JsonObject -> {
                add(fill.getValue("kind").word)
                addAll(if (fill.getValue("kind").word == "linear") fill.numbers("from") + fill.numbers("to") else fill.numbers("center") + fill.getValue("radius").number)
                fill.getValue("stops").jsonArray.map { it.jsonObject }.forEach { addAll(listOf(it.getValue("at").number, it.getValue("colour").word, it["opacity"]?.number ?: 1.0)) }
            }
        }
        command["stroke"]?.jsonObject?.let { addAll(listOf("stroke", it.getValue("colour").word, it.getValue("width").number, it.getValue("round").jsonPrimitive.boolean)) }
        add(command.getValue("trim").number)
    }

    /** The painter against the table's own commands, painted here the plainest way, in light and dark. */
    @Test
    fun everyFrameIsPaintedAsTheTableSays() {
        val density = 2f
        for (case in cases) {
            val name = case.getValue("figure").word
            val figure = figures.getValue(name)
            val strong = case.getValue("weight").number != 1.0
            for (dark in listOf(false, true)) {
                val shade = Shade(dark, strong)
                val wide = (width * density).toInt()
                val high = (width * density / figure.scene.aspect).toInt()
                val ground = figure.ground(shade).first().toArgb()
                val ours = Bitmap.createBitmap(wide, high, Bitmap.Config.ARGB_8888).apply { eraseColor(ground) }
                FigurePainter(figure, wide.toFloat(), (wide / figure.scene.aspect).toFloat(), density, shade).draw(Canvas(ours), case.getValue("t").number)
                val theirs = Bitmap.createBitmap(wide, high, Bitmap.Config.ARGB_8888).apply { eraseColor(ground) }
                case.getValue("commands").jsonArray.forEach { paint(Canvas(theirs), it.jsonObject, figure, shade, wide / figure.scene.aspect.toFloat()) }
                val a = ours.pixels()
                val b = theirs.pixels()
                val off = a.indices.count { apart(a[it], b[it]) > 24 }
                val why = "$name at ${case.getValue("t")}, $shade"
                assertTrue("$why: $off of ${a.size} pixels differ", off < a.size / 500)
                assertTrue("$why draws nothing", a.count { it != ground } > a.size / 10)
            }
        }
    }

    private fun Bitmap.pixels() = IntArray(width * height).also { getPixels(it, 0, width, 0, 0, width, height) }
    private fun apart(a: Int, b: Int) = listOf(16, 8, 0).maxOf { abs((a shr it and 0xFF) - (b shr it and 0xFF)) }

    private fun paint(canvas: Canvas, command: JsonObject, figure: Figure, shade: Shade, scale: Float) {
        fun path(steps: JsonElement) = Path().apply {
            for (step in steps.jsonArray.map { it.jsonArray }) {
                val p = step.drop(1).map { it.number.toFloat() * scale }
                when (step[0].word) {
                    "M" -> moveTo(p[0], p[1])
                    "L" -> lineTo(p[0], p[1])
                    "Q" -> quadTo(p[0], p[1], p[2], p[3])
                    "C" -> cubicTo(p[0], p[1], p[2], p[3], p[4], p[5])
                    else -> close()
                }
            }
        }
        val opacity = command.getValue("opacity").number
        val before = canvas.saveLayerAlpha(null, (opacity * 255).toInt())
        command["matrix"]?.let {
            val (a, b, c, d) = command.numbers("matrix").map { n -> n.toFloat() }
            val (x, y) = command.numbers("matrix").drop(4).map { n -> n.toFloat() * scale }
            canvas.concat(Matrix().apply { setValues(floatArrayOf(a, c, x, b, d, y, 0f, 0f, 1f)) })
        }
        command["clip"]?.let { canvas.clipPath(path(it)) }
        val trim = command.getValue("trim").number.toFloat()
        for (shape in command.getValue("shapes").jsonArray.map { it.jsonObject }) {
            fun at(key: String) = shape.numbers(key).map { it.toFloat() * scale }
            fun one(key: String) = shape.getValue(key).number.toFloat() * scale
            val kind = shape.getValue("kind").word
            val outline = when (kind) {
                "path" -> path(shape.getValue("elements"))
                "line" -> Path().apply { moveTo(at("from")[0], at("from")[1]); lineTo(at("to")[0], at("to")[1]) }
                "ellipse" -> Path().apply { addOval(at("center").let { (x, y) -> RectF(x - one("rx"), y - one("ry"), x + one("rx"), y + one("ry")) }, Path.Direction.CW) }
                else -> Path().apply { addRoundRect(at("origin").let { (x, y) -> RectF(x, y, x + at("size")[0], y + at("size")[1]) }, one("radius"), one("radius"), Path.Direction.CW) }
            }
            command["fill"]?.takeIf { kind != "line" }?.let { fill ->
                canvas.drawPath(outline, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    if (fill is JsonPrimitive) color = figure.colour(fill.content, shade).toArgb() else shader = gradient(fill.jsonObject, figure, shade, scale)
                })
            }
            command["stroke"]?.jsonObject?.let { stroke ->
                val part = PathMeasure(outline, false).run { Path().also { getSegment(0f, length * trim, it, true) } }
                canvas.drawPath(if (trim < 1) part else outline, Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    color = figure.colour(stroke.getValue("colour").word, shade).toArgb()
                    strokeWidth = stroke.getValue("width").number.toFloat() * scale
                    val round = stroke.getValue("round").jsonPrimitive.boolean
                    strokeCap = if (round) Paint.Cap.ROUND else Paint.Cap.BUTT
                    strokeJoin = if (round) Paint.Join.ROUND else Paint.Join.MITER
                    strokeMiter = checkNotNull(figure.miterLimit).toFloat()
                })
            }
        }
        canvas.restoreToCount(before)
    }

    private fun gradient(fill: JsonObject, figure: Figure, shade: Shade, scale: Float): Shader {
        val stops = fill.getValue("stops").jsonArray.map { it.jsonObject }
        val colours = stops.map { stop -> figure.colour(stop.getValue("colour").word, shade).let { it.copy(alpha = stop["opacity"]?.number?.toFloat() ?: 1f) }.toArgb() }.toIntArray()
        val places = stops.map { it.getValue("at").number.toFloat() }.toFloatArray()
        fun at(key: String) = fill.numbers(key).map { it.toFloat() * scale }
        return if (fill.getValue("kind").word == "linear") LinearGradient(at("from")[0], at("from")[1], at("to")[0], at("to")[1], colours, places, Shader.TileMode.CLAMP) else
            RadialGradient(at("center")[0], at("center")[1], fill.getValue("radius").number.toFloat() * scale, colours, places, Shader.TileMode.CLAMP)
    }

    /** Two overlapping shapes in a half-clear layer: the overlap is no darker. */
    @Test
    fun aLayersOpacityIsOneForItsWholeGroup() {
        val square = """{"kind":"path","start":[0.1,0.1],"segments":[{"kind":"line","to":[0.7,0.1]},{"kind":"line","to":[0.7,0.7]},{"kind":"line","to":[0.1,0.7]}],"closed":true}"""
        val scene = Json.parseToJsonElement("""{"version":1,"aspect":1,"duration":1,"segmentEnds":[1],"layers":[{"name":"two","opacity":0.5,"fill":"ink","shapes":[$square,${square.replace("0.1", "0.3").replace("0.7", "0.9")}]}]}""")
        val ink = FigureInkValues("#000000", "#000000", "#000000", "#000000")
        val figure = checkNotNull(Figure.of(LibraryFigureArt(scene, listOf("ink", "groundTop", "groundBottom").associateWith { ink }, 1.0, 0.0)))
        val bitmap = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888)
        FigurePainter(figure, 100f, 100f, 1f, Shade(dark = false, strong = false)).draw(Canvas(bitmap), 1.0)
        val (alone, both) = listOf(20, 50).map { Color(bitmap.getPixel(it, it)).alpha }
        assertEquals(0.5f, alone, 0.01f)
        assertEquals(alone, both, 0f)
    }

    @Test
    fun anArcHasOneCurveForEachQuarterTurnAndNeverMoreThanSixteen() {
        val rows = listOf(
            Triple(40.0355, 130.0355, 1), Triple(76.01169999999999, 256.0117, 2), Triple(152.0193, 512.0193, 4),
            Triple(0.0, 90.0, 1), Triple(0.0, 90.001, 2), Triple(0.0, 1e300, 16), Triple(0.0, -Double.MAX_VALUE, 16),
        )
        for ((from, to, pieces) in rows) assertEquals("$from to $to", pieces, tokens { arc(it, 0.0, 0.0, 1.0, 1.0, from, to) }.count { it == "C" })
    }
}

/** What a shape asks of its pen: "M", x, y and so on, as `figure-command-cases.json` writes it. */
fun tokens(draw: (Pen) -> Unit): List<Any> = buildList {
    draw(object : Pen {
        override fun move(x: Double, y: Double) { addAll(listOf("M", x, y)) }
        override fun line(x: Double, y: Double) { addAll(listOf("L", x, y)) }
        override fun quad(cx: Double, cy: Double, x: Double, y: Double) { addAll(listOf("Q", cx, cy, x, y)) }
        override fun cubic(ax: Double, ay: Double, bx: Double, by: Double, x: Double, y: Double) { addAll(listOf("C", ax, ay, bx, by, x, y)) }
        override fun close() { add("Z") }
        override fun ellipse(x: Double, y: Double, rx: Double, ry: Double) { addAll(listOf("ellipse", x, y, rx, ry)) }
        override fun rect(x: Double, y: Double, width: Double, height: Double, radius: Double) { addAll(listOf("rect", x, y, width, height, radius)) }
    })
}
