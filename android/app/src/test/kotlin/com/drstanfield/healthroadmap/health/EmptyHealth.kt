package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import kotlinx.serialization.json.Json

/** A drawing of its own, equal to no other. `vitals` are its measures. */
internal fun emptyHealth(vararg vitals: String, erase: String? = null) = Health(
    Json.decodeFromString<ScreenAnswer>(
        """{"plan":{},"erase":${erase?.let { "\"$it\"" }},"myData":{"unitSystem":"si","profile":{"heightUnit":"cm"},"bloodTests":[],
            "vitals":[${vitals.joinToString { """{"metric":"$it","label":"$it","unit":""}""" }}],
            "psa":{"metric":"psa","label":"PSA","unit":"ng/mL"},"medications":[],"screenings":[],"months":{"past":[],"future":[]},
            "supplements":{"active":[],"stopped":[],"choices":[],"units":[]}}}""",
    ),
    emptyList(),
)
