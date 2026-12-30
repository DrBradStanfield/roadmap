package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.MyDataRow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The trend and chart colours in health-core's `shared-constants.json`, which the app packs. */
@Serializable
class RowTints(private val metricTint: Map<String, String>, private val labTint: String) {
    fun of(row: MyDataRow): String = metricTint[row.metric].takeIf { row.series == null } ?: labTint

    /** Blood pressure's second line. */
    val diastolic: String get() = metricTint["diastolic_bp"] ?: labTint

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        fun read(text: String): RowTints = json.decodeFromString(text)
    }
}
