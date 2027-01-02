package com.drstanfield.healthroadmap.ui

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.values.MoveAction
import com.drstanfield.healthroadmap.values.MoveFlow
import com.drstanfield.healthroadmap.values.MoveResult
import com.drstanfield.healthroadmap.values.MoveView
import com.drstanfield.healthroadmap.values.Values
import com.drstanfield.healthroadmap.values.ValuesEvent
import com.drstanfield.healthroadmap.values.answer
import com.drstanfield.healthroadmap.values.canMove
import com.drstanfield.healthroadmap.values.panelOrNull
import com.drstanfield.healthroadmap.values.view
import java.time.LocalDate

@Composable
fun MoveTestSheet(sheet: Values.Moving, values: ValueControls) {
    val words = pageWords()
    val send = values.send
    val busy = sheet.flow is MoveFlow.Saving
    val panel = sheet.flow.panelOrNull
    val day = panel?.to ?: sheet.source.day
    val answer = sheet.answer
    fun pick(to: String) = send(MoveAction.Pick(to, SystemClock.elapsedRealtime() + values.words.advancePauseMs))
    val first = when (answer) {
        is MoveTestAnswer.Preview -> answer.question
        is MoveTestAnswer.Invalid -> answer.message
        is MoveTestAnswer.Changed -> answer.message
        else -> null
    }
    BackHandler { send(ValuesEvent.Closed) }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding()) {
        SheetBar(sheet.source.title,
            cancel = { TextButton({ send(ValuesEvent.Closed) }, enabled = !busy) { Text(phoneWord("common.cancel")) } },
            save = { TextButton({ send(MoveAction.Press) }, enabled = sheet.canMove) { Text(words.move) } },
        )
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), Arrangement.spacedBy(12.dp)) {
            SheetCard {
                TextButton({ send(MoveAction.Calendar) }, enabled = !busy) { Text("${phoneWord("entry.day")} ${LocalDates.current.day(day)}") }
                when (val failure = (sheet.flow as? MoveFlow.Open)?.failure) {
                    MoveResult.Error -> Problem(words.moveFailed)
                    is MoveResult.Invalid -> Problem(failure.message)
                    null -> Unit
                }
                if (sheet.view == MoveView.Unavailable) TextButton({ pick(day) }) { Text(phoneWord("common.retry")) }
                if (first != null) Text(first)
                if (answer is MoveTestAnswer.Preview) {
                    answer.rows.forEach { Text(it.text) }
                    answer.report?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
            if (answer is MoveTestAnswer.Preview) ClashChoices(answer, sheet, send)
        }
    }
    if (sheet.flow is MoveFlow.Calendar) DayDialog(LocalDate.parse(day), phoneWord("common.cancel"), { send(MoveAction.Back) }) {
        pick(it.toString())
    }
    val ready = sheet.view as? MoveView.Ready
    if (sheet.flow is MoveFlow.Open && ready != null && first != null) {
        val view = LocalView.current
        LaunchedEffect(ready) {
            // Frame callbacks resume after sleep. Elapsed time includes the sleep itself.
            while (SystemClock.elapsedRealtime() < ready.due) withFrameMillis { }
            view.announceForAccessibility(first)
            send(MoveAction.Said(ready))
        }
    }
}

@Composable
private fun ClashChoices(answer: MoveTestAnswer.Preview, sheet: Values.Moving, send: (ValuesEvent) -> Unit) {
    val panel = sheet.flow.panelOrNull
    val busy = sheet.flow is MoveFlow.Saving
    answer.clashes.forEach { clash ->
        SheetCard {
            Text(clash.heading, Modifier.semantics { heading() })
            Column(Modifier.selectableGroup()) {
                for ((keep, label) in listOf("held" to clash.held, "moving" to clash.moving)) {
                    val selected = panel?.answers?.get(clash.heldId) == keep
                    Row(Modifier.fillMaxWidth().selectable(selected, !busy, Role.RadioButton) {
                        send(MoveAction.Choose(clash.heldId, keep))
                    }.padding(vertical = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        RadioButton(selected, null, enabled = !busy)
                        Text(label)
                    }
                }
            }
        }
    }
}
