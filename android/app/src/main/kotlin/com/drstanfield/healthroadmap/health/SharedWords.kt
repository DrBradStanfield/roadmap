package com.drstanfield.healthroadmap.health

/** health-core's own words that no door sends, the engine's for a record that changed, and the iPhone's for a record that will not open, and About you. `SharedRulesTest` holds each to its source. */
object SharedWords {
    const val WHY = "Why this suggestion?"
    const val SOURCES = "Sources"
    const val BACK = "Back"
    const val PREVIOUS = "Previous reading"
    const val NOT_OPENED = "Your record could not be opened"
    const val NOT_OPENED_DETAIL = "Your saved record could not be opened, so nothing will be saved over it."
    const val DID_NOT_LOAD = "Your record did not load"
    const val DID_NOT_LOAD_DETAIL = "Your saved record did not load, so nothing will be saved over it. Close the app and open it again to try again."
    const val NOT_SAVED = "That could not be saved."
    const val NOT_CONFIRMED = "This phone could not confirm that this was saved. Check it before you try again."
    const val CHANGED = "Your record changed while this was open, so this was not saved. Close this and enter the value again."
    const val CHAT_ERASED = "Your data was deleted since the chat suggested this, so it was not saved."
    const val ABOUT_YOU = "About you"
    const val BIRTH_YEAR = "Birth year"
    const val BIRTH_MONTH = "Birth month"
    const val NOT_SET = "Not set"
    const val ALCOHOL = "Alcohol"
}

/** health-core's `isSourceLink`, held to `library-source-link-cases.json`. */
fun isSourceLink(url: String): Boolean = url.startsWith("https://", ignoreCase = true)
