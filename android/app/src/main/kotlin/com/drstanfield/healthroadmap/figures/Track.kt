package com.drstanfield.healthroadmap.figures

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

enum class Easing { linear, smooth, hold }

private fun smooth(x: Double) = x * x * (3 - 2 * x)

/** A window of the play with its own progress, eased at both ends. */
@Serializable
class Phase(private val from: Double, private val to: Double) {
    init {
        require(0 <= from && from < to && to <= 1)
    }

    fun progress(t: Double) = smooth(((t - from) / (to - from)).coerceIn(0.0, 1.0))
}

/** What moves over the play: one number, or a place's two. Before the first key and after the last it holds still. One key alone never moves. */
abstract class Track(private val easing: Easing, private val times: DoubleArray, private val values: Array<DoubleArray>, private val phase: Phase?) {
    protected fun at(play: Double, axis: Int): Double {
        val t = if (phase == null) play else phase.progress(play)
        val next = times.indexOfFirst { it > t }
        if (next == -1) return values.last()[axis]
        if (next == 0) return values[0][axis]
        val before = values[next - 1][axis]
        if (easing == Easing.hold) return before
        val x = (t - times[next - 1]) / (times[next] - times[next - 1])
        return before + (values[next][axis] - before) * if (easing == Easing.smooth) smooth(x) else x
    }
}

class Amount(easing: Easing, times: DoubleArray, values: Array<DoubleArray>, phase: Phase?) : Track(easing, times, values, phase) {
    fun at(t: Double) = at(t, 0)
}

class Spot(easing: Easing, times: DoubleArray, values: Array<DoubleArray>, phase: Phase?) : Track(easing, times, values, phase) {
    fun x(t: Double) = at(t, 0)
    fun y(t: Double) = at(t, 1)
}

internal class TrackReader<T : Track>(private val axes: Int, private val phases: Map<String, Phase>, private val make: (Easing, DoubleArray, Array<DoubleArray>, Phase?) -> T) : SceneReader<T>() {
    override fun read(json: JsonDecoder, element: JsonElement): T {
        if (element !is JsonObject) return make(Easing.linear, doubleArrayOf(0.0), arrayOf(value(element)), null)
        val keys = json.json.decodeFromJsonElement(Keys.serializer(), element)
        require(keys.frames.size in 2..MOST_KEYS)
        val times = keys.frames.map { it.at }
        require(rising(times) && times.first() >= 0 && times.last() <= 1)
        return make(keys.easing, times.toDoubleArray(), Array(times.size) { value(keys.frames[it].value) }, keys.phase?.let(phases::getValue))
    }

    private fun value(element: JsonElement): DoubleArray = when (element) {
        is JsonPrimitive -> doubleArrayOf(element.double).also { require(axes == 1) }
        else -> element.jsonArray.map { it.jsonPrimitive.double }.toDoubleArray().also { require(axes == 2 && it.size == 2) }
    }

    @Serializable
    private class Keys(val easing: Easing, val frames: List<Key>, val phase: String? = null)

    @Serializable
    private class Key(val at: Double, val value: JsonElement)
}

/** Reads one part of a scene by hand. The app never writes one. */
internal abstract class SceneReader<T> : KSerializer<T> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor
    override fun serialize(encoder: Encoder, value: T) = throw UnsupportedOperationException()
    override fun deserialize(decoder: Decoder): T = (decoder as JsonDecoder).let { read(it, it.decodeJsonElement()) }
    protected abstract fun read(json: JsonDecoder, element: JsonElement): T
}

/** A bare name is a flat colour. */
internal object FillReader : SceneReader<Fill>() {
    override fun read(json: JsonDecoder, element: JsonElement): Fill {
        if (element is JsonPrimitive) return Fill.Flat(element.content).also { require(element.isString) }
        val gradient = element.jsonObject
        val rest = JsonObject(gradient - "kind")
        return when ((gradient["kind"] as? JsonPrimitive)?.content) {
            "linear" -> json.json.decodeFromJsonElement(Fill.Linear.serializer(), rest)
            "radial" -> json.json.decodeFromJsonElement(Fill.Radial.serializer(), rest)
            else -> throw IllegalArgumentException("Not a gradient")
        }
    }
}
