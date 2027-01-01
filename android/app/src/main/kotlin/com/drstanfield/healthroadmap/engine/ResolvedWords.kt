package com.drstanfield.healthroadmap.engine

import android.content.res.AssetManager
import com.drstanfield.healthroadmap.bridge.EngineDoor
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

private val nonSpace = Regex("""[^\p{Z}\u0009-\u000D\u0085]""")
private val mark = Regex("""\{[a-zA-Z]+\}|[{}]""")
private fun marks(text: String) = mark.findAll(text).map { it.value }.sorted().toList()

internal fun String.filled(vararg values: Pair<String, String>) = mark.replace(this) { match ->
    values.firstOrNull { "{${it.first}}" == match.value }?.second ?: match.value
}

class ResolvedWords internal constructor(packaged: String, answer: String? = null) {
    private val labels = buildMap {
        val table = Json.decodeFromString<Map<String, Map<String, String>>>(packaged)
        val given = answer?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() }
        for ((group, originals) in table) {
            val replacements = given?.get(group) as? JsonObject
            for ((key, original) in originals) {
                val text = (replacements?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
                put("$group.$key", text?.takeIf { usable(it, original) } ?: original)
            }
        }
    }

    private fun usable(text: String, original: String) = nonSpace.containsMatchIn(text) && marks(text) == marks(original)

    internal fun phoneWord(key: String): String = labels.getValue(key)
}

internal fun AssetManager.packagedWords() = open("phone-words.json").bufferedReader().use { it.readText() }

internal class EngineParts(val host: EngineHost, val words: ResolvedWords? = null)

internal suspend fun EngineHost.parts(packaged: String?): EngineParts {
    if (packaged == null) return EngineParts(this)
    val answer = call(EngineDoor.PHONE_WORDS_JSON, emptyList()).valueOrNull() as? DoorAnswer.Text
    return EngineParts(this, ResolvedWords(packaged, answer?.text))
}
