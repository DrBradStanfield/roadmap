package com.drstanfield.healthroadmap.screenings

import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.ScreeningMonths
import kotlin.math.abs

/** health-core's `screeningMonthChoices`, held to `screening-month-choices-cases.json`. A stored day, or a month outside `all`, stays offered first, as it is. */
fun monthsOffered(all: List<String>, stored: String, min: String?): List<String> {
    val months = all.filter { min.isNullOrEmpty() || it >= min }
    return if (stored.isEmpty() || stored in months) months else listOf(stored) + months
}

/** Newest first, but for one still to come. */
fun ScreeningMonths.offered(field: FormField.Month): List<String> =
    if (field.`when` == FUTURE) monthsOffered(future, field.value, field.min) else monthsOffered(past.reversed(), field.value, field.min)

/** What is picked once the year is `year`: that year's nearest month to the one picked, or the year alone while no month is. */
fun inYear(offered: List<String>, picked: String, year: String): String =
    if (picked.length < MONTH) year else offered.filter { it.year == year }.minBy { abs(it.monthOfYear - picked.monthOfYear) }

val String.year: String get() = take(4)
private val String.monthOfYear: Int get() = drop(5).take(2).toIntOrNull() ?: 0
private const val MONTH = 7
private const val FUTURE = "future"
