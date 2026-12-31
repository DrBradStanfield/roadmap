package com.drstanfield.healthroadmap.medicines

import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.entry.on
import com.drstanfield.healthroadmap.health.plain
import com.drstanfield.healthroadmap.record.Seen
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** What the rows, the ask and the edit name in mg. */
const val MG = "mg"
private const val TAKING = "taking"

/** The names are `contract-medicine-sheet.ts`'s. */
@Serializable
sealed interface Dose {
    @Serializable
    @SerialName("listed")
    data class Listed(val mg: Double) : Unprinted(), Dose

    /** The recorded dose, in its row's own unit, when the sheet cannot list it or take it typed. */
    @Serializable
    @SerialName("held")
    data class Held(val mg: Double) : Unprinted(), Dose

    @Serializable
    @SerialName("typed")
    data class Typed(val text: String) : Unprinted(), Dose

    @Serializable
    @SerialName("notSure")
    data object NotSure : Dose
}

/** With no `dose` one must still be picked. */
@Serializable
data class MedicineDraft(val status: String, val drug: String?, val dose: Dose?) : Unprinted()

/** The sheet as it opened. A late answer names the one it is for. */
class OpenMedicine(val row: RecordMedicineRow, val seen: Seen)

data class MedicineSheet(val opened: OpenMedicine, val draft: MedicineDraft = opened.row.start(), val turn: Turn = Turn()) : Unprinted() {
    private val row get() = opened.row
    private val taking get() = draft.status == TAKING
    val doses: List<Double> get() = row.doses(draft.drug)
    val asksMedicine: Boolean get() = taking && row.choices.size > 1
    val asksDose: Boolean get() = taking && (draft.dose is Dose.Held && draft.drug == row.drug || row.choice(draft.drug) != null && (doses.isNotEmpty() || row.typedDose))
}

// These three are health-core's `record-medicine-sheet.ts`, held to its `medicine-sheet-cases.json`. What Save does is asked of the engine.

private fun RecordMedicineRow.choice(drug: String?) = choices.singleOrNull() ?: choices.find { it.value == drug }
private fun RecordMedicineRow.doses(drug: String?) = choice(drug)?.doses.orEmpty()

fun RecordMedicineRow.start(): MedicineDraft {
    val drug = drug ?: choices.singleOrNull()?.value
    val saved = dose
    val inMg = doseUnit.isNullOrEmpty() || doseUnit == MG
    val opens = when {
        status != TAKING || typedDose && !inMg -> null
        saved == null -> Dose.NotSure
        inMg && saved in doses(drug) -> Dose.Listed(saved)
        typedDose -> Dose.Typed(saved.plain())
        else -> Dose.Held(saved)
    }
    return MedicineDraft(status ?: TAKING, drug, opens)
}

fun RecordMedicineRow.pick(draft: MedicineDraft, drug: String): MedicineDraft {
    val kept = when (val dose = draft.dose) {
        is Dose.Held -> drug == draft.drug
        is Dose.Listed -> dose.mg in doses(drug)
        else -> true
    }
    return draft.copy(drug = drug, dose = draft.dose.takeIf { kept })
}

sealed interface MedicineEvent : EntryEvent.Typed {
    data class StatusPicked(val status: String) : Unprinted(), MedicineEvent
    data class DrugPicked(val drug: String) : Unprinted(), MedicineEvent
    data class DosePicked(val dose: Dose) : Unprinted(), MedicineEvent
}

fun MedicineSheet.on(event: EntryEvent): Pair<MedicineSheet, EntryEffect?> {
    if (event !is MedicineEvent) return turn.on(event).let { (next, effect) -> copy(turn = next) to effect }
    val next = when (event) {
        is MedicineEvent.StatusPicked -> draft.copy(status = event.status)
        is MedicineEvent.DrugPicked -> opened.row.pick(draft, event.drug)
        // A tap on a strength of the medicine picked before.
        is MedicineEvent.DosePicked -> if (event.dose is Dose.Listed && event.dose.mg !in doses) draft else draft.copy(dose = event.dose)
    }
    return if (!turn.open || next == draft) this to null else copy(draft = next, turn = turn.changed()) to EntryEffect.Judge
}
