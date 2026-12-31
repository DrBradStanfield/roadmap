package com.drstanfield.healthroadmap.ui

import android.text.format.DateFormat
import androidx.compose.runtime.staticCompositionLocalOf
import java.time.LocalDate
import java.time.Month
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

/** The record's YYYY-MM-DD days in the phone's language. A day that does not read shows as it is. */
class Dates(private val locale: Locale) {
    private val day = formatter(locale, "dMMMy")
    private val month = formatter(locale, "MMMy")
    private val dayAndMonth = formatter(locale, "dMMM")
    private val monthOnly = formatter(locale, "LLL")

    fun day(iso: String): String = written(iso, day)
    fun month(iso: String): String = written(iso, month)

    /** A screening's month (YYYY-MM), or the whole day an upload gave. */
    fun screening(text: String): String = "$text-01".let { first -> month(first).takeIf { it != first } } ?: day(text)
    fun dayAndMonth(epochDay: Long): String = LocalDate.ofEpochDay(epochDay).format(dayAndMonth)
    fun monthOnly(epochDay: Long): String = LocalDate.ofEpochDay(epochDay).format(monthOnly)

    /** A month (YYYY-MM) without its year. Anything else shows whole. */
    fun monthAlone(text: String): String = text.drop(5).toIntOrNull()?.takeIf { text.length == 7 && it in 1..12 }?.let(::monthName) ?: screening(text)

    /** `number` is 1 for January. */
    fun monthName(number: Int): String = Month.of(number).getDisplayName(TextStyle.FULL_STANDALONE, locale)

    private fun written(iso: String, form: DateTimeFormatter) = runCatching { LocalDate.parse(iso).format(form) }.getOrDefault(iso)

    private fun formatter(locale: Locale, parts: String) = DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, parts), locale)
}

val LocalDates = staticCompositionLocalOf { Dates(Locale.getDefault()) }
