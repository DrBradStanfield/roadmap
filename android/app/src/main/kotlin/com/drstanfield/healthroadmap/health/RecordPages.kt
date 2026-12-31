package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.StatTile
import com.drstanfield.healthroadmap.record.Seen

class MeasureDetails(val seen: Seen, val due: String?, val tiles: List<StatTile>, val guides: List<LibraryLink>)

sealed interface ReadEvent<out T> {
    data class Ask(val details: MeasureDetails) : ReadEvent<Nothing>
    data class Answer<T>(val value: T?) : ReadEvent<T>
}

val <T> Load<T>.retained: T?
    get() = when (this) {
        is Load.Reading -> kept
        is Load.Unread -> kept
        is Load.Shown -> value
        Load.Loading, Load.Failed -> null
    }

val Load<MeasureRead>.available: MeasureRead?
    get() = if (this is Load.Unread) null else retained

fun <T> Load<T>.transition(event: ReadEvent<T>): Load<T> = when (event) {
    is ReadEvent.Ask -> Load.Reading(retained, event.details)
    is ReadEvent.Answer -> when (this) {
        is Load.Reading -> event.value?.let { Load.Shown(it) } ?: Load.Unread(kept, details)
        else -> this
    }
}

fun readingWidth(fontScale: Float) = 620f * fontScale

fun Health.egfrReading(page: String, derived: String): Reading? {
    if (screen.myData.planRows?.egfrOnPage != page) return null
    return lines.firstNotNullOfOrNull { (it.content as? Content.Value)?.takeIf { value -> value.id == derived }?.reading }
}
