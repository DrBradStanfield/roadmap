package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.drstanfield.healthroadmap.engine.filled
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.TypedNumber
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.values.ValueEvent
import com.drstanfield.healthroadmap.values.ValueSheet
import com.drstanfield.healthroadmap.values.ValuesEvent
import com.drstanfield.healthroadmap.values.hasOwnUnit
import com.drstanfield.healthroadmap.values.isPressure

/** The iPhone's value sheet, over the whole screen. */
@Composable
fun ValueSheetPage(sheet: ValueSheet, words: QuestionWords, send: (ValuesEvent) -> Unit) {
    val w = words.entryWords
    val shown = sheet.shown
    val turn = sheet.turn
    val ask = { event: EntryEvent -> send(ValuesEvent.Asked(event)) }
    val title = shown.correcting?.let { phoneWord("entry.correct").replace("{day}", LocalDates.current.day(it.day)) } ?: shown.row.label
    BackHandler { send(ValuesEvent.Closed) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding().imePadding()) {
        SheetBar(
            title,
            cancel = { TextButton({ send(ValuesEvent.Closed) }, enabled = !turn.busy) { Text(phoneWord("common.cancel"), style = MaterialTheme.typography.bodyLarge) } },
            save = { TextButton({ ask(EntryEvent.Continued(turn.revision)) }, enabled = turn.canSave) { Text(phoneWord("common.save"), style = MaterialTheme.typography.titleMedium) } },
        )
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(12.dp)) {
            SheetCard {
                if (shown.row.isPressure) PressureBoxes(sheet, words, ask) else Number(sheet, w.placeholder) { ask(ValueEvent.TextChanged(it)) }
                if (shown.named?.typesUnit == true) WordsBox(shown.unit, phoneWord("entry.printedUnit"), Modifier.fillMaxWidth(), AS_PRINTED) { ask(ValueEvent.UnitNamed(it)) }
                if (shown.row.hasOwnUnit) UnitChoice(words, shown.seen.lpaUnit, !turn.busy) { ask(ValueEvent.UnitTapped(it)) }
            }
            shown.named?.units?.takeIf { it.size > 1 }?.let { units ->
                Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) {
                    MenuRow(phoneWord("entry.unit"), shown.unit, units.associateWith { it }, shown.unit, turn.open) { ask(ValueEvent.UnitNamed(it)) }
                }
            }
            val now = shown.now?.let { phoneWord("entry.now").filled("value" to it, "unit" to shown.unit).trim() }
            Problem(turn.entry.problem(), Modifier.padding(horizontal = 16.dp), TextAlign.Start, otherwise = now)
            (turn.entry as? Entry.Judged)?.answer?.offer?.let { offer ->
                SheetCard {
                    Text(offer.question, style = MaterialTheme.typography.bodyLarge)
                    TextButton({ ask(ValueEvent.UnitTapped(offer.unit)) }, contentPadding = PaddingValues(0.dp)) { Text(offer.action, style = MaterialTheme.typography.bodyLarge) }
                }
            }
            if (shown.correcting == null) DayCard(sheet, ask)
        }
    }
    (turn.entry as? Entry.Occupied)?.let { ReplaceDialog(if (shown.row.isPressure) w.pressureOccupied else w.occupied, w.kept, w, ask) }
}

/** A lab's unit, in the letters it was printed in. */
private val AS_PRINTED = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false)

/** The three stand side by side, or the title goes under the buttons in large text. */
@Composable
fun SheetBar(title: String, cancel: @Composable () -> Unit, save: @Composable () -> Unit) {
    val name = @Composable { modifier: Modifier ->
        Text(title, modifier.semantics { heading() }, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
    }
    Column(Modifier.padding(horizontal = 4.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            cancel()
            if (!largeText()) name(Modifier.weight(1f).padding(horizontal = 4.dp))
            save()
        }
        if (largeText()) name(Modifier.fillMaxWidth().padding(horizontal = 12.dp))
    }
}

@Composable
fun SheetCard(content: @Composable ColumnScope.() -> Unit) =
    Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) { Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp), content = content) }

@Composable
private fun Number(sheet: ValueSheet, zero: String, type: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val box = @Composable { modifier: Modifier ->
        NumberBox(sheet.text, sheet.shown.row.label, null, sheet.shown.now ?: zero, TypedNumber.VALUE, modifier.focusRequester(focus), type)
    }
    val unit = @Composable { if (sheet.shown.named?.typesUnit != true) Text(sheet.shown.unit, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Normal), color = MaterialTheme.colorScheme.onSurfaceVariant) }
    if (largeText()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            box(Modifier.fillMaxWidth())
            unit()
        }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            box(Modifier.weight(1f))
            unit()
        }
    }
}

@Composable
private fun UnitChoice(words: QuestionWords, chosen: String, ready: Boolean, choose: (String) -> Unit) {
    val unit = phoneWord("entry.unit")
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().semantics { contentDescription = unit }) {
        words.lpaUnits.forEachIndexed { index, unit ->
            SegmentedButton(
                chosen == unit,
                { choose(unit) },
                SegmentedButtonDefaults.itemShape(index, words.lpaUnits.size),
                Modifier.heightIn(min = 48.dp),
                enabled = ready,
                icon = {},
            ) { Text(unit, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}

@Composable
private fun DayCard(sheet: ValueSheet, ask: (EntryEvent) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) {
        Beside(phoneWord("entry.day"), LocalDates.current.day(sheet.day.toString()), Modifier.clickable(!sheet.turn.busy, role = Role.Button) { picking = true }, opens = R.drawable.chevron_down)
    }
    if (picking) {
        DayDialog(sheet.day, phoneWord("common.cancel"), { picking = false }) {
            picking = false
            ask(ValueEvent.DayPicked(it))
        }
    }
}
