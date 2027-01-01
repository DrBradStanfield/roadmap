package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.screenings.Asked
import com.drstanfield.healthroadmap.screenings.Screenings
import com.drstanfield.healthroadmap.screenings.ScreeningsEvent
import com.drstanfield.healthroadmap.screenings.TestEvent
import com.drstanfield.healthroadmap.screenings.monthsOffered

/** Adds or corrects one test, over the whole screen. Nothing is written before Save. */
@Composable
fun TestPage(open: Screenings.Testing, controls: ScreeningControls) {
    val (test, entry) = open
    val ready = !entry.busy
    val close = { controls.send(ScreeningsEvent.Closed) }
    val send = { event: TestEvent -> controls.send(ScreeningsEvent.Tested(test, event)) }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding()) {
        SheetBar(
            if (test.editing == null) phoneWord("screening.addTest") else phoneWord("screening.editTest"),
            cancel = { TextButton(close, enabled = ready) { Text(phoneWord("common.cancel"), style = MaterialTheme.typography.bodyLarge) } },
            save = { TextButton({ send(TestEvent.Save) }, enabled = entry.canSave) { Text(phoneWord("common.save"), style = MaterialTheme.typography.titleMedium) } },
        )
        val scroll = rememberScrollState()
        val first = remember(test) { entry.shown }
        // The step just opened stands lowest.
        LaunchedEffect(entry.shown, scroll.maxValue) { if (entry.shown != first && scroll.maxValue < Int.MAX_VALUE) scroll.animateScrollTo(scroll.maxValue) }
        Column(Modifier.weight(1f).verticalScroll(scroll).padding(16.dp), Arrangement.spacedBy(12.dp)) {
            if (test.choices.methods.size > 1) Options(test.question.orEmpty(), test.choices.methods.associate { it.value to it.label }, entry.draft.method, ready) { send(TestEvent.MethodPicked(it)) }
            if (entry.shown == Asked.MONTH) {
                SheetCard {
                    Heading(phoneWord("screening.when"))
                    MonthChoice(entry.draft.month, monthsOffered(test.months, test.editing?.date.orEmpty(), null), ready) { send(TestEvent.MonthPicked(it)) }
                    MainButton(phoneWord("screening.next"), ready) { send(TestEvent.MonthDone) }
                }
            }
            if (entry.shown == Asked.RESULT) {
                SheetCard {
                    Heading(phoneWord("screening.when"))
                    TextButton({ send(TestEvent.MonthAgain) }, enabled = ready) { Text(LocalDates.current.screening(entry.draft.month), style = MaterialTheme.typography.bodyLarge) }
                }
                Options(test.choices.resultQuestion, test.choices.results.associate { it.value to it.label }, entry.draft.result, ready) { send(TestEvent.ResultPicked(it)) }
            }
            Problem(entry.message, Modifier.fillMaxWidth())
            if (test.editing != null) {
                TextButton({ controls.send(ScreeningsEvent.RemoveTapped) }, Modifier.fillMaxWidth(), ready) {
                    Text(controls.words.screeningWords.removeTest, style = MaterialTheme.typography.bodyLarge, color = if (ready) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
fun Heading(words: String) = Text(words, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)

/** One answer of `options`, by value. */
@Composable
fun Options(question: String, options: Map<String, String>, chosen: String?, ready: Boolean, choose: (String) -> Unit) = SheetCard {
    Heading(question)
    Column {
        for ((option, words) in options) {
            Row(
                Modifier.fillMaxWidth().selectable(option == chosen, ready, Role.RadioButton) { choose(option) }.heightIn(min = 48.dp).padding(vertical = 8.dp),
                Arrangement.spacedBy(12.dp),
                Alignment.CenterVertically,
            ) {
                RadioButton(option == chosen, null, enabled = ready)
                Text(words, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}
