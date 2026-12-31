package com.drstanfield.healthroadmap.ui

import androidx.compose.material3.ExperimentalMaterial3Api
import java.time.LocalDate
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. */
@OptIn(ExperimentalMaterial3Api::class)
class DayDialogTest {
    @Test
    fun noLaterDayCanBePicked() {
        val today = LocalDate.now()
        assertTrue(UpToToday.isSelectableDate(today.millis))
        assertTrue(UpToToday.isSelectableDate(today.minusYears(30).millis))
        assertFalse(UpToToday.isSelectableDate(today.plusDays(1).millis))
        assertTrue(UpToToday.isSelectableYear(today.year))
        assertFalse(UpToToday.isSelectableYear(today.year + 1))
    }
}
