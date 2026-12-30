package com.drstanfield.healthroadmap.ui

import android.text.format.DateFormat
import androidx.compose.runtime.staticCompositionLocalOf
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The record's YYYY-MM-DD days in the phone's language. A day that does not read shows as it is. */
class Dates(locale: Locale) {
    private val day = formatter(locale, "dMMMy")
    private val month = formatter(locale, "MMMy")

    fun day(iso: String): String = written(iso, day)
    fun month(iso: String): String = written(iso, month)
    fun month(epochDay: Long): String = LocalDate.ofEpochDay(epochDay).format(month)

    private fun written(iso: String, form: DateTimeFormatter) = runCatching { LocalDate.parse(iso).format(form) }.getOrDefault(iso)

    private fun formatter(locale: Locale, parts: String) = DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, parts), locale)
}

val LocalDates = staticCompositionLocalOf { Dates(Locale.getDefault()) }
