package com.drstanfield.healthroadmap.health

import java.time.Instant
import java.time.ZoneOffset

/** The iPhone's `DayText.latestBirthMonth`, held to the same table in `shared-constants.json`: the day furthest ahead on Earth. */
fun latestBirthMonth(year: Long, now: Instant): Int = now.atOffset(ZoneOffset.ofHours(14)).run { if (year == this.year.toLong()) monthValue else 12 }
