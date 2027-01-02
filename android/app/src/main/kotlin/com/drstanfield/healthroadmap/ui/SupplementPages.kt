package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.TypedNumber
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.supplements.SupplementDraft
import com.drstanfield.healthroadmap.supplements.SupplementEvent
import com.drstanfield.healthroadmap.supplements.SupplementPage
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.supplements.SupplementsEvent

/** Over the whole screen. Nothing is written before Save, or a tap on a name to add. */
@Composable
fun SupplementPageShown(page: SupplementPage, controls: SupplementControls) {
    BackHandler { controls.send(SupplementsEvent.Closed) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding().imePadding()) {
        val ask = { event: EntryEvent -> controls.send(SupplementsEvent.Asked(page.opened, event)) }
        when (page) {
            is SupplementPage.Sheet -> SheetShown(page, controls, ask)
            is SupplementPage.Search -> SearchShown(page, controls, ask)
        }
    }
}

@Composable
private fun Cancel(page: SupplementPage, controls: SupplementControls) =
    TextButton({ controls.send(SupplementsEvent.Closed) }, enabled = !page.turn.busy) { Text(phoneWord("common.cancel"), style = MaterialTheme.typography.bodyLarge) }

@Composable
private fun SheetShown(sheet: SupplementPage.Sheet, controls: SupplementControls, ask: (EntryEvent) -> Unit) {
    val words = controls.words
    val (taken, draft) = sheet.opened to sheet.draft
    val turn = sheet.turn
    val change = { next: SupplementDraft -> ask(SupplementEvent.DraftChanged(next)) }
    SheetBar(taken.entry.name, { Cancel(sheet, controls) }) {
        TextButton({ ask(EntryEvent.Continued(turn.revision)) }, enabled = turn.canSave) { Text(phoneWord("common.save"), style = MaterialTheme.typography.titleMedium) }
    }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(12.dp)) {
        SheetCard {
            Text(phoneWord("supplement.dose"), style = MaterialTheme.typography.bodyLarge)
            NumberBox(draft.dose, phoneWord("supplement.dose"), null, words.entryWords.placeholder, TypedNumber.DOSE, Modifier.fillMaxWidth()) { change(draft.copy(dose = it)) }
        }
        Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) {
            val units = taken.units(SharedWords.NOT_SET)
            MenuRow(phoneWord("entry.unit"), units[draft.unit], units, draft.unit, turn.open) { change(draft.copy(unit = it)) }
        }
        Problem(turn.entry.problem(), Modifier.padding(horizontal = 16.dp), TextAlign.Start, otherwise = taken.day)
        if (taken.own != null) taken.words?.let { which ->
            SheetCard {
                Text(which.whichOne, style = MaterialTheme.typography.bodyLarge)
                WordsBox(draft.name, which.placeholder, Modifier.fillMaxWidth()) { change(draft.copy(name = it)) }
            }
        }
        SheetCard {
            TextButton({ controls.send(SupplementsEvent.StopTapped) }, Modifier.fillMaxWidth(), !turn.busy) {
                Text(words.supplementWords.stop.replace("{name}", taken.entry.name), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge, color = if (turn.busy) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error)
            }
            Quiet(words.supplementWords.stopDetail)
        }
    }
}

@Composable
private fun SearchShown(search: SupplementPage.Search, controls: SupplementControls, ask: (EntryEvent) -> Unit) {
    SearchPage(phoneWord("supplement.addTitle"), phoneWord("supplement.search"), search.text, search.turn, { Cancel(search, controls) }, { ask(SupplementEvent.TextChanged(it)) }) {
        items(search.found) { option ->
            val featured = search.opened.choices.any { it.key == option.key && it.featured }
            Beside(
                if (option.key == null) phoneWord("supplement.addName").replace("{name}", option.name) else option.name, null,
                Modifier.clickable(!search.turn.busy, role = Role.Button) { ask(SupplementEvent.Chosen(option)) },
                under = phoneWord("supplement.featured").takeIf { featured }, opens = R.drawable.add.takeUnless { largeText() },
            )
        }
    }
}

/** What a supplement asks before it is stopped, and why a change was not saved. */
@Composable
fun SupplementsOver(controls: SupplementControls) = when (val state = controls.state) {
    is Supplements.Idle -> state.words?.let { MessageDialog(it, notSaved = true) { controls.send(SupplementsEvent.Closed) } } ?: Unit
    is Supplements.Stopping -> controls.words.run {
        val title = supplementWords.stopTitle.replace("{name}", state.sheet.opened.entry.name)
        RemoveDialog(title, null, supplementWords.stopNow, entryWords.cancel, { controls.send(SupplementsEvent.Confirmed) }) { controls.send(SupplementsEvent.Closed) }
    }
    is Supplements.Saving, is Supplements.Open -> Unit
}
