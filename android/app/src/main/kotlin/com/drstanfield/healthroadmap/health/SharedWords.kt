package com.drstanfield.healthroadmap.health

/** health-core's own words that no door sends. `SharedRulesTest` holds each to its source. */
object SharedWords {
    const val WHY = "Why this suggestion?"
    const val SOURCES = "Sources"
    const val BACK = "Back"
    const val PREVIOUS = "Previous reading"
}

/** health-core's `isSourceLink`, held to `library-source-link-cases.json`. */
fun isSourceLink(url: String): Boolean = url.startsWith("https://", ignoreCase = true)
