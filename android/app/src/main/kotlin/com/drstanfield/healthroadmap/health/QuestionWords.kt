package com.drstanfield.healthroadmap.health

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The words both phones ask in, from health-core's `shared-constants.json`, which the app packs. */
@Serializable
class QuestionWords(val questionWords: Questions, val entryWords: Entry, val birthYearMin: Int) {
    @Serializable
    class Questions(
        val `continue`: String,
        val progress: String,
        val sex: String,
        val female: String,
        val male: String,
        val sexTitle: String,
        val sexDetail: String,
        val month: String,
        val year: String,
        val birthTitle: String,
        val birthDetail: String,
        val height: String,
        val heightTitle: String,
        val heightDetail: String,
        val weightTitle: String,
        val weightDetail: String,
        val units: String,
        val cm: String,
        val ftIn: String,
        val kg: String,
        val lb: String,
        val ft: String,
        val inch: String,
        val feet: String,
        val inches: String,
        val centimetres: String,
        val pounds: String,
        val kilograms: String,
        val weightOccupied: String,
        val replaceWeight: String,
    )

    @Serializable
    class Entry(val save: String, val cancel: String, val now: String, val placeholder: String, val replace: String)

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        fun read(text: String): QuestionWords = json.decodeFromString(text)
    }
}
