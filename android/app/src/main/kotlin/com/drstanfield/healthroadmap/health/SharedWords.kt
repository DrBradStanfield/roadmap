package com.drstanfield.healthroadmap.health

/** health-core's own words that no door sends, and the iPhone's for a record that will not open. `SharedRulesTest` holds each to its source. */
object SharedWords {
    const val WHY = "Why this suggestion?"
    const val SOURCES = "Sources"
    const val BACK = "Back"
    const val PREVIOUS = "Previous reading"
    const val NOT_OPENED = "Your record could not be opened"
    const val NOT_OPENED_DETAIL = "Your saved record could not be opened, so nothing will be saved over it."
    const val DID_NOT_LOAD = "Your record did not load"
    const val DID_NOT_LOAD_DETAIL = "Your saved record did not load, so nothing will be saved over it. Close the app and open it again to try again."
}

/** health-core's `isSourceLink`, held to `library-source-link-cases.json`. */
fun isSourceLink(url: String): Boolean = url.startsWith("https://", ignoreCase = true)
