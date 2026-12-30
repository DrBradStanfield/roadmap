package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.EditOutcome
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryPage
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.json.Json

/** The engine's doors over the generated types. A screen adds the door it needs here. */
class EngineClient(private val host: EngineHost, private val deviceId: String) {

    /** Asked with My health's layout. */
    suspend fun screen(record: String, now: Instant, units: String = NO_UNITS, market: String? = null): EngineResult<ScreenAnswer> =
        host.call(
            EngineDoor.SCREEN_JSON,
            listOf(record, now.wire(), deviceId, units, market == US, market.orEmpty(), true),
        ).read(ScreenAnswer.serializer())

    suspend fun edit(record: String, edit: EngineEdit, now: Instant, units: String = NO_UNITS): EngineResult<EditOutcome> =
        host.call(
            EngineDoor.APPLY_EDIT_JSON,
            listOf(record, Json.encodeToString(EngineEdit.serializer(), edit), now.wire(), deviceId, units),
        ).read(EditOutcome.serializer())

    suspend fun history(record: String, metric: String, series: String?, now: Instant, units: String = NO_UNITS): EngineResult<MetricHistory> =
        host.call(
            EngineDoor.HISTORY_JSON,
            listOf(record, metric, now.wire(), deviceId, units) + listOfNotNull(series),
        ).read(MetricHistory.serializer())

    suspend fun aboutPage(metric: String): LibraryLink? = optional(EngineDoor.ABOUT_PAGE_FOR, listOf(metric), LibraryLink.serializer())

    suspend fun guideLink(place: String, key: String): LibraryLink? = optional(EngineDoor.GUIDE_LINK_FOR, listOf(place, key), LibraryLink.serializer())

    suspend fun libraryPage(id: String): LibraryPage? = optional(EngineDoor.LIBRARY_PAGE_JSON, listOf(id), LibraryPage.serializer())

    suspend fun libraryReading(id: String): LibraryReading? = optional(EngineDoor.LIBRARY_READING_JSON, listOf(id), LibraryReading.serializer())

    private suspend fun <T : Any> optional(door: EngineDoor, args: List<String>, type: KSerializer<T>): T? =
        host.call(door, args).read(type.nullable).valueOrNull()

    companion object {
        private const val NO_UNITS = "{}"
        private const val US = "US"
        private val iso = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

        /** JavaScript's toISOString(), milliseconds always there. */
        internal fun Instant.wire(): String = iso.format(this)
    }
}
