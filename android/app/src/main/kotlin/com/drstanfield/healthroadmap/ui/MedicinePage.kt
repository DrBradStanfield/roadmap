package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.TypedNumber
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.plain
import com.drstanfield.healthroadmap.medicines.Dose
import com.drstanfield.healthroadmap.medicines.MG
import com.drstanfield.healthroadmap.medicines.MedicineEvent
import com.drstanfield.healthroadmap.medicines.MedicineSheet
import com.drstanfield.healthroadmap.medicines.Medicines
import com.drstanfield.healthroadmap.medicines.MedicinesEvent
import com.drstanfield.healthroadmap.medicines.MedicinesModel

/** The medicine that is open, and what a person can do with one. `model` is null where nothing can be changed. */
class MedicineControls(val state: Medicines, val words: QuestionWords, private val model: MedicinesModel?) {
    fun open(key: String) = model?.open(key) ?: Unit
    fun send(event: MedicinesEvent) = model?.send(event) ?: Unit
}

/** The iPhone's medicine sheet, over the whole screen. The status, medicine and dose are saved together, on Save. */
@Composable
fun MedicinePage(sheet: MedicineSheet, controls: MedicineControls) {
    val (opened, draft, turn) = sheet
    val row = opened.row
    val close = { controls.send(MedicinesEvent.Closed) }
    val ask = { event: EntryEvent -> controls.send(MedicinesEvent.Asked(opened, event)) }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding().imePadding()) {
        SheetBar(
            row.label,
            cancel = { TextButton(close, enabled = !turn.busy) { Text(phoneWord("common.cancel"), style = MaterialTheme.typography.bodyLarge) } },
            save = { TextButton({ ask(EntryEvent.Continued(turn.revision)) }, enabled = turn.canSave) { Text(phoneWord("common.save"), style = MaterialTheme.typography.titleMedium) } },
        )
        val scroll = rememberScrollState()
        // The words come last, where the keyboard can hide them. They are laid out in the next frame.
        LaunchedEffect(turn.words) {
            if (turn.words != null) {
                withFrameNanos { }
                scroll.animateScrollTo(scroll.maxValue)
            }
        }
        Column(Modifier.weight(1f).verticalScroll(scroll).padding(16.dp), Arrangement.spacedBy(12.dp)) {
            Options(phoneWord("medicine.status"), controls.words.medicineWords.statuses, draft.status, !turn.busy) { ask(MedicineEvent.StatusPicked(it)) }
            if (sheet.asksMedicine) Options(phoneWord("medicine.medicine"), row.choices.associate { it.value to it.label }, draft.drug, !turn.busy) { ask(MedicineEvent.DrugPicked(it)) }
            if (sheet.asksDose) {
                SheetCard {
                    Heading(phoneWord("medicine.dose"))
                    (draft.dose as? Dose.Held)?.let { Quiet("${it.mg.plain()} ${row.doseUnit ?: MG}") }
                    DoseChips(sheet) { ask(MedicineEvent.DosePicked(it)) }
                    (draft.dose as? Dose.Typed)?.let { dose ->
                        val focus = remember { FocusRequester() }
                        LaunchedEffect(Unit) { focus.requestFocus() }
                        NumberBox(dose.text, phoneWord("medicine.dose"), MG, controls.words.entryWords.placeholder, TypedNumber.VALUE, Modifier.fillMaxWidth().focusRequester(focus)) { ask(MedicineEvent.DosePicked(Dose.Typed(it))) }
                    }
                }
            }
            Problem(turn.entry.problem(), Modifier.padding(horizontal = 16.dp), TextAlign.Start)
        }
    }
}

@Composable
private fun DoseChips(sheet: MedicineSheet, pick: (Dose) -> Unit) = FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(if (largeText()) 8.dp else 0.dp)) {
    val picked = sheet.draft.dose
    val chip = @Composable { label: String, dose: Dose, on: Boolean ->
        FilterChip(on, { if (!on) pick(dose) }, { Text(label, Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.bodyLarge) }, Modifier.semantics { role = Role.RadioButton }, !sheet.turn.busy)
    }
    for (mg in sheet.doses) chip("${mg.plain()} $MG", Dose.Listed(mg), picked == Dose.Listed(mg))
    if (sheet.opened.row.typedDose) chip(phoneWord("medicine.other"), Dose.Typed(""), picked is Dose.Typed)
    chip(phoneWord("common.notSure"), Dose.NotSure, picked == Dose.NotSure)
}
