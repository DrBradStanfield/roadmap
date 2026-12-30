package com.drstanfield.healthroadmap.engine

import android.app.Instrumentation
import android.os.ParcelFileDescriptor
import androidx.test.platform.app.InstrumentationRegistry
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

internal val instrumentation: Instrumentation get() = InstrumentationRegistry.getInstrumentation()

internal fun testText(name: String): String = instrumentation.context.assets.open(name).use { it.readBytes().decodeToString() }

internal fun appText(name: String): String = instrumentation.targetContext.assets.open(name).use { it.readBytes().decodeToString() }

internal fun shell(command: String): String =
    ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes().decodeToString().trim() }

/** A device's time zone and language. */
@Serializable
internal data class Place(val name: String, val zone: String, val locale: String) {
    fun moveIn() {
        shell("cmd alarm set-timezone $zone")
        check((1..50).any { shell("getprop persist.sys.timezone") == zone || Thread.sleep(100).let { false } }) { "the phone stayed out of $zone" }
        TimeZone.setDefault(TimeZone.getTimeZone(zone))
        Locale.setDefault(Locale.forLanguageTag(locale))
    }

    companion object {
        val HOME = Place("utc", "UTC", "en-US")
        val all: List<Place> by lazy { Json.decodeFromString(testText("places.json")) }
    }
}
