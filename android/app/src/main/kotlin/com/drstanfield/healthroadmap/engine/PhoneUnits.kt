package com.drstanfield.healthroadmap.engine

import android.icu.util.LocaleData
import android.icu.util.ULocale
import java.util.Locale

/** CLDR's `ms` word for the units chosen in the phone's settings, else its region's. */
internal fun Locale.measurement(): String = getUnicodeLocaleType(MS) ?: regionMeasurement()

internal fun Locale.regionMeasurement(): String {
    val region = Locale.Builder().setLocale(this).setUnicodeLocaleKeyword(MS, null).build()
    return when (LocaleData.getMeasurementSystem(ULocale.forLocale(region))) {
        LocaleData.MeasurementSystem.US -> "ussystem"
        LocaleData.MeasurementSystem.UK -> "uksystem"
        else -> "metric"
    }
}

private const val MS = "ms"
