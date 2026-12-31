package com.drstanfield.healthroadmap.medicines

import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Unprinted

/** Whether a medicine's sheet is open. */
sealed interface Medicines {
    data object Idle : Medicines
    data class Open(val sheet: MedicineSheet) : Unprinted(), Medicines
}

sealed interface MedicinesEvent {
    data class Opened(val sheet: MedicineSheet) : Unprinted(), MedicinesEvent
    data class Asked(val opened: OpenMedicine, val event: EntryEvent) : Unprinted(), MedicinesEvent
    data object Closed : MedicinesEvent
    data object Erased : MedicinesEvent
}

/** What the engine or the record is asked for the sheet. */
data class MedicineAsk(val effect: EntryEffect, val sheet: MedicineSheet) : Unprinted()

fun transition(state: Medicines, event: MedicinesEvent): Pair<Medicines, MedicineAsk?> = when (state) {
    Medicines.Idle -> if (event is MedicinesEvent.Opened) Medicines.Open(event.sheet) to MedicineAsk(EntryEffect.Judge, event.sheet) else state to null
    is Medicines.Open -> {
        val sheet = state.sheet
        when {
            event == MedicinesEvent.Erased || event == MedicinesEvent.Closed && !sheet.turn.busy -> Medicines.Idle to null
            event !is MedicinesEvent.Asked || event.opened !== sheet.opened -> state to null
            event.event is EntryEvent.Saved -> (if (sheet.turn.busy) Medicines.Idle else state) to null
            else -> sheet.on(event.event).let { (next, effect) -> Medicines.Open(next) to effect?.let { MedicineAsk(it, next) } }
        }
    }
}
