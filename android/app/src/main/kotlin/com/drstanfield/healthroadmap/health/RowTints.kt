package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.TopicBand
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The trend and chart colours in health-core's `shared-constants.json`, which the app packs. */
@Serializable
class RowTints(
    private val metricTint: Map<String, String>,
    private val metricTintDark: Map<String, String>,
    private val labTint: String,
    private val labTintDark: String,
    val markerTint: TopicBand,
) {
    private fun metrics(dark: Boolean) = if (dark) metricTintDark else metricTint
    private fun lab(dark: Boolean) = if (dark) labTintDark else labTint

    fun of(row: MyDataRow, dark: Boolean): String = metrics(dark)[row.metric].takeIf { row.series == null } ?: lab(dark)

    /** Of a chart's first line. Null for a lab's own test, which the iPhone draws in the app's accent. */
    fun line(row: MyDataRow, dark: Boolean): String? = metrics(dark)[row.metric] ?: lab(dark).takeIf { row.series == null }

    fun diastolic(dark: Boolean): String? = metrics(dark)["diastolic_bp"]

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        fun read(text: String): RowTints = json.decodeFromString(text)
    }
}
