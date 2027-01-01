package com.drstanfield.healthroadmap.values

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.entry.carryOut
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.id
import com.drstanfield.healthroadmap.health.rows
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.problem
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

typealias ValueJudge = suspend (sheet: ValueSheet, editing: Boolean) -> Verdict?

/** Holds the open sheet and what is typed in it, in memory only. */
class ValuesModel(private val store: RecordStore, private val judge: ValueJudge = { sheet, editing -> store.values.judge(sheet, editing) }) : ViewModel() {
    // Snapshot state, not a flow: a text box needs its own text back at once, or fast typing loses letters.
    var state: Values by mutableStateOf(Values.Idle())
        private set

    init {
        viewModelScope.launch {
            store.state.map { store.open }.distinctUntilChanged().collect { record ->
                if (record != null && state is Values.Moving) send(MoveAction.Refresh(record))
            }
        }
        viewModelScope.launch { store.erasures.collect { send(ValuesEvent.Erased) } }
    }

    fun send(event: ValuesEvent) {
        val (next, effect) = transition(state, event)
        state = next
        if (effect != null) viewModelScope.launch { send(carryOut(effect)) }
    }

    /** Opens the value page of a test the search shows, over the record as it now is. */
    fun pick(test: BloodTestFound) {
        val record = store.open ?: return
        val shown = if (test.row == null) Shown(MyDataRow("", test.name, ""), null, record.seen, named = NamedTest(test.units)) else Shown(record.health.screen.myData.rows.find { it.id == test.row } ?: return, null, record.seen)
        send(ValuesEvent.Opened(shown, LocalDate.now()))
    }

    private suspend fun carryOut(effect: ValuesEffect): ValuesEvent = when (effect) {
        is ValuesEffect.Preview -> {
            val record = store.open
            val answer = withContext(Dispatchers.Default) { record?.let { store.preview(it, effect.panel.from, effect.panel.to) } }
            MoveAction.Preview(effect.reading, answer)
        }
        is ValuesEffect.Move -> effect.sheet.run {
            val result = store.moveTest(source.seen, answer as MoveTestAnswer.Preview, (flow as MoveFlow.Open).panel.answers)
            MoveAction.Finished(revision, result)
        }
        is ValuesEffect.Search -> effect.search.run { ValuesEvent.Found(turn.revision, store.open?.let { store.values.search(text, it.health.screen.myData) }) }
        is ValuesEffect.SwitchUnits -> ValuesEvent.Landed(store.switchUnits(effect.shown, effect.to))
        is ValuesEffect.Remove -> ValuesEvent.Landed(store.remove(effect.removal).problem)
        is ValuesEffect.Ask -> effect.sheet.let { sheet ->
            // A refused save ends the typing, so its number is judged whole until the next key.
            val editing = effect.effect == EntryEffect.Judge && sheet.turn.words == null
            val judged = suspend { judge(sheet, editing) }
            ValuesEvent.Asked(store.carryOut(effect.effect, sheet.turn.revision, sheet.shown.seen, judged) { switched(sheet.shown, it) }, sheet.turn.revision)
        }
    }

    /** The sheet goes on in the units the record and this phone now have, and is still refused after an erase. */
    private suspend fun switched(shown: Shown, to: String): ValueEvent.UnitLanded {
        val words = store.switchUnits(shown, to)
        val record = store.open
        val row = record?.health?.screen?.myData?.rows?.find { it.id == shown.row.id } ?: return ValueEvent.UnitLanded(shown, words ?: SharedWords.NOT_SAVED)
        val value = shown.correcting?.let { old -> store.reader(record).measure(row)?.history?.rows?.find { it.id == old.id } }
        return ValueEvent.UnitLanded(Shown(row, value ?: shown.correcting, shown.seen.inUnitsOf(record.seen), value?.value), words)
    }
}

/** Lp(a)'s unit is the record's own. Any other test's is this phone's choice. Answers why it did not change, or null. */
private suspend fun RecordStore.switchUnits(shown: Shown, to: String): String? =
    (if (shown.row.hasOwnUnit) save(EngineEdit.LpaUnit(to), shown.seen) else chooseUnits(shown.row.metric, to)).problem
