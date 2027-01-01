package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DatePickerState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import com.drstanfield.healthroadmap.health.ValueWords
import java.time.LocalDate

/** Any day up to today. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DayDialog(day: LocalDate?, cancel: String, close: () -> Unit, done: String? = null, pick: (LocalDate) -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val state = remember { DatePickerState(locale, day?.millis, selectableDates = UpToToday) }
    DatePickerDialog(
        onDismissRequest = close,
        confirmButton = { TextButton({ state.selectedDateMillis?.let { pick(LocalDate.ofEpochDay(Math.floorDiv(it, DAY))) } }, enabled = state.selectedDateMillis != null) { Text(done ?: ValueWords.OK) } },
        dismissButton = { TextButton(close) { Text(cancel) } },
    ) {
        // A dialog's window has a registry of its own, which Android would keep outside the app.
        CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
            DatePicker(state, Modifier.verticalScroll(rememberScrollState()), title = null, headline = null, showModeToggle = false)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
internal object UpToToday : SelectableDates {
    override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= LocalDate.now().millis
    override fun isSelectableYear(year: Int) = year <= LocalDate.now().year
}

/** The picker counts a day from its start in UTC, wherever the phone is. */
internal val LocalDate.millis: Long get() = toEpochDay() * DAY
private const val DAY = 86_400_000L
