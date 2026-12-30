package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.EditOutcome
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.json.Json

/** The engine's doors over the generated types. A screen adds the door it needs here. */
class EngineClient(private val host: EngineHost, private val deviceId: String) {

    suspend fun screen(record: String, now: Instant, units: String = NO_UNITS, market: String? = null): EngineResult<ScreenAnswer> =
        host.call(
            EngineDoor.SCREEN_JSON,
            listOf(record, now.wire(), deviceId, units, market == US) + listOfNotNull(market),
        ).read(ScreenAnswer.serializer())

    suspend fun edit(record: String, edit: EngineEdit, now: Instant, units: String = NO_UNITS): EngineResult<EditOutcome> =
        host.call(
            EngineDoor.APPLY_EDIT_JSON,
            listOf(record, Json.encodeToString(EngineEdit.serializer(), edit), now.wire(), deviceId, units),
        ).read(EditOutcome.serializer())

    companion object {
        private const val NO_UNITS = "{}"
        private const val US = "US"
        private val iso = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

        /** JavaScript's toISOString(), milliseconds always there. */
        internal fun Instant.wire(): String = iso.format(this)
    }
}
