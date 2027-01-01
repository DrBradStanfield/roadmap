package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.ValueWords
import java.time.LocalDate

@Composable
fun MainButton(words: String, ready: Boolean, tap: () -> Unit) {
    Button(tap, Modifier.fillMaxWidth().heightIn(min = 52.dp), ready) { Text(words, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium) }
}

/** The engine's words, or the app's own when the engine gave no answer. */
@Composable
fun Entry.problem(): String? = when (this) {
    is Entry.Waiting -> words
    is Entry.Judged -> words ?: if (answer == null) stringResource(R.string.failed) else answer.message
    Entry.Saving, is Entry.Occupied -> null
}

/** The day holds a value already. */
@Composable
fun ReplaceDialog(title: String, detail: String, words: QuestionWords.Entry, send: (EntryEvent) -> Unit) = AlertDialog(
    onDismissRequest = { send(EntryEvent.Declined) },
    confirmButton = { TextButton({ send(EntryEvent.Replaced) }) { Text(words.replace) } },
    dismissButton = { TextButton({ send(EntryEvent.Declined) }) { Text(words.cancel) } },
    title = { Text(title) },
    text = { DialogText(detail) },
)

/** Words to read, and OK. One that could not be confirmed may be saved, so it has no title that says otherwise. */
@Composable
fun MessageDialog(words: String, notSaved: Boolean, read: () -> Unit) = AlertDialog(
    onDismissRequest = read,
    confirmButton = { TextButton(read) { Text(ValueWords.OK) } },
    title = if (notSaved && words != SharedWords.NOT_CONFIRMED) { { Text(ValueWords.NOT_SAVED) } } else null,
    text = { DialogText(words) },
)

/** A dialog's window has a registry of its own, which Android would keep outside the app. */
@Composable
fun DialogText(words: String) = CompositionLocalProvider(LocalSaveableStateRegistry provides null) { Text(words, Modifier.verticalScroll(rememberScrollState())) }

/** TalkBack says it as it appears. With no problem it says `otherwise`, quietly. */
@Composable
fun Problem(words: String?, modifier: Modifier = Modifier, align: TextAlign = TextAlign.Center, otherwise: String? = null) {
    Text(
        words ?: otherwise.orEmpty(),
        modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = if (words == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
        textAlign = align,
        style = MaterialTheme.typography.bodySmall,
    )
}

/** Side by side, or one above the other in large text. */
@Composable
fun SideBySide(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    if (largeText()) {
        Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
            first(Modifier.fillMaxWidth())
            second(Modifier.fillMaxWidth())
        }
    } else {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            first(Modifier.weight(1f))
            second(Modifier.weight(1f))
        }
    }
}

@Composable
fun SexChoice(sex: String?, words: QuestionWords.Questions, ready: Boolean, choose: (String) -> Unit) {
    val choice = @Composable { label: String, value: String, modifier: Modifier ->
        val chosen = sex == value
        Surface(
            modifier.selectable(chosen, ready, Role.Button) { choose(value) },
            RoundedCornerShape(18.dp),
            if (chosen) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
        ) { Text(label, Modifier.heightIn(min = 64.dp).padding(16.dp, 20.dp), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge) }
    }
    SideBySide({ choice(words.female, "female", it) }, { choice(words.male, "male", it) })
}

@Composable
fun MonthPicker(label: String, month: Long?, latest: Int, ready: Boolean, modifier: Modifier, notSet: String = "", pick: (Long) -> Unit) {
    val dates = LocalDates.current
    // A synced record can hold a month still to come, or no month at all, which shows as it is.
    val name = { number: Long -> if (number in 1..12) dates.monthName(number.toInt()) else "$number" }
    Picker(label, month, (1L..latest).toList(), 1, name, notSet, ready, modifier, pick)
}

@Composable
fun YearPicker(label: String, year: Long?, earliest: Int, ready: Boolean, modifier: Modifier, notSet: String = "", pick: (Long) -> Unit) {
    val now = LocalDate.now().year.toLong()
    // With none picked the list opens where the iPhone's wheel does, so most people scroll only a little.
    Picker(label, year, (earliest..now).reversed().toList(), now - 40, Long::toString, notSet, ready, modifier, pick)
}

/** Opens with what is picked in the middle, or else `start`. */
@Composable
fun <T> Picker(label: String, picked: T?, choices: List<T>, start: T?, name: (T) -> String, notSet: String, ready: Boolean, modifier: Modifier, pick: (T) -> Unit) =
    Picker(label, picked, choices, start, name, notSet, ready, modifier, 1, pick)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun <T> Picker(label: String, picked: T?, choices: List<T>, start: T?, name: (T) -> String,
    notSet: String, ready: Boolean, modifier: Modifier, maxLines: Int, pick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(open, { open = it && ready }, modifier) {
        OutlinedTextField(
            picked?.let(name) ?: notSet,
            onValueChange = {},
            Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable),
            ready,
            readOnly = true,
            singleLine = maxLines == 1,
            maxLines = maxLines,
            textStyle = MaterialTheme.typography.bodyLarge,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
        )
        val scroll = rememberScrollState()
        ExposedDropdownMenu(open, { open = false }, scrollState = scroll) {
            LaunchedEffect(scroll.maxValue) {
                val whole = scroll.maxValue + scroll.viewportSize
                if (scroll.maxValue in 1..<Int.MAX_VALUE) scroll.scrollTo(whole * choices.indexOf(picked ?: start) / choices.size - scroll.viewportSize / 2)
            }
            for (choice in choices) {
                DropdownMenuItem(
                    { Text(name(choice), style = MaterialTheme.typography.bodyLarge) },
                    {
                        open = false
                        pick(choice)
                    },
                    contentPadding = PaddingValues(16.dp, 8.dp),
                )
            }
        }
    }
}
