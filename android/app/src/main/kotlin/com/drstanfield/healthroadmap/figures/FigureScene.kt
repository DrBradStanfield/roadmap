package com.drstanfield.healthroadmap.figures

import kotlin.math.cos
import kotlin.math.sin
import kotlinx.serialization.Contextual
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.modules.SerializersModule

/** health-core's `scene.ts`, version 1. The frame is `aspect` wide and 1 tall, with y down. `segmentEnds` are fractions of the play, which lasts `duration` seconds. */
@Serializable
class FigureScene(
    private val version: Double,
    val aspect: Double,
    val duration: Double,
    val segmentEnds: List<Double>,
    private val phases: Map<String, Phase> = emptyMap(),
    val layers: List<Layer>,
) {
    init {
        require(version == 1.0 && aspect in 0.25..4.0 && duration in 0.1..30.0)
        require(segmentEnds.size <= 32 && segmentEnds.lastOrNull() == 1.0 && segmentEnds.first() > 0 && rising(segmentEnds))
        require(phases.size <= 32 && layers.size <= MOST_SHAPES)
    }

    val colours: Set<String>
        get() = layers.flatMapTo(mutableSetOf()) { layer ->
            listOfNotNull(layer.stroke?.colour) + when (val fill = layer.fill) {
                null -> emptyList()
                is Fill.Flat -> listOf(fill.colour)
                is Fill.Gradient -> fill.stops.map { it.colour }
            }
        }

    companion object {
        /** Refuses anything the format does not name, as the iPhone does. */
        fun read(scene: JsonElement): FigureScene {
            val phases = scene.jsonObject["phases"]?.let { Json.decodeFromJsonElement(MapSerializer(String.serializer(), Phase.serializer()), it) }.orEmpty()
            return reader(phases).decodeFromJsonElement(serializer(), scene)
        }

        /** A track names its phase, so the phases are read first. */
        internal fun reader(phases: Map<String, Phase>) = Json {
            serializersModule = SerializersModule {
                contextual(Amount::class, TrackReader(1, phases, ::Amount))
                contextual(Spot::class, TrackReader(2, phases, ::Spot))
            }
        }
    }
}

/** Each shape is filled, then stroked, before the next. The whole layer has one opacity, so an overlap is not darker. */
@Serializable
class Layer(
    val name: String,
    val shapes: List<Shape>,
    @Contextual private val opacity: Amount? = null,
    val fill: Fill? = null,
    val stroke: Stroke? = null,
    val clip: Shape? = null,
    val transform: Transform? = null,
) {
    init {
        require(shapes.size <= MOST_SHAPES && (clip == null || clip is Shape.Path))
        require(stroke?.trim == null || shapes.singleOrNull().let { it is Shape.Path || it is Shape.Line })
    }

    fun opacity(t: Double): Double = if (opacity == null) 1.0 else opacity.at(t)

    /** How much of the stroke is drawn, from its start. */
    fun trim(t: Double): Double = if (stroke?.trim == null) 1.0 else stroke.trim.at(t)
}

@Serializable
class Stroke(val colour: String, private val width: Double, val round: Boolean, @Contextual val trim: Amount? = null) {
    init {
        require(width > 0)
    }

    /** In frame units, as is `floor`, the thinnest line. `weight` thickens every line. */
    fun width(floor: Double, weight: Double): Double = maxOf(floor, width) * weight
}

/** Scales about the origin, turns clockwise in degrees, then moves. */
@Serializable
class Transform(@Contextual private val translate: Spot, @Contextual private val rotate: Amount, @Contextual private val scale: Spot? = null) {
    /** Fills `into` with a, b, c, d, tx and ty: x becomes ax + cy + tx, and y becomes bx + dy + ty. */
    fun at(t: Double, into: DoubleArray) {
        val turn = Math.toRadians(rotate.at(t))
        val wide = if (scale == null) 1.0 else scale.x(t)
        val high = if (scale == null) 1.0 else scale.y(t)
        into[0] = wide * cos(turn)
        into[1] = wide * sin(turn)
        into[2] = -high * sin(turn)
        into[3] = high * cos(turn)
        into[4] = translate.x(t)
        into[5] = translate.y(t)
    }
}

/** Places are in frame units. */
@Serializable(FillReader::class)
sealed interface Fill {
    class Flat(val colour: String) : Fill

    sealed interface Gradient : Fill {
        val stops: List<Stop>
    }

    @Serializable
    class Linear(val from: List<Double>, val to: List<Double>, override val stops: List<Stop>) : Gradient {
        init {
            require(from.size == 2 && to.size == 2 && stops.size in 2..MOST_KEYS)
        }
    }

    /** The last stop's colour goes on past `radius`. */
    @Serializable
    class Radial(val center: List<Double>, val radius: Double, override val stops: List<Stop>) : Gradient {
        init {
            require(center.size == 2 && radius > 0 && stops.size in 2..MOST_KEYS)
        }
    }

    @Serializable
    class Stop(val at: Double, val colour: String, val opacity: Double = 1.0)
}

private const val MOST_SHAPES = 256
internal const val MOST_KEYS = 128

internal fun rising(values: List<Double>) = values.zipWithNext().all { (before, after) -> before < after }
