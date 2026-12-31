package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.supplements.SupplementChange
import com.drstanfield.healthroadmap.supplements.Supplements
import com.drstanfield.healthroadmap.supplements.SupplementsEvent
import com.drstanfield.healthroadmap.supplements.SupplementsModel

/** What a person can do with their supplements, and what they are doing now. `model` is null where nothing can be changed. */
class SupplementControls(val state: Supplements, val words: QuestionWords, private val model: SupplementsModel?) {
    val ready: Boolean get() = model != null && state is Supplements.Idle

    /** The page that is open. It stays drawn under the question that asks before a supplement is stopped. */
    val open: Supplements.Open? get() = (state as? Supplements.Stopping)?.let { Supplements.Open(it.sheet) } ?: state as? Supplements.Open

    fun change(change: SupplementChange) = model?.tap(change) ?: Unit
    fun edit(entry: SupplementEntry, own: String?, day: String?) = model?.open(entry, own, day) ?: Unit
    fun search() = model?.search() ?: Unit
    fun send(event: SupplementsEvent) = model?.send(event) ?: Unit
}

private val BESIDE_TICK = 52.dp

/** A suggested supplement: a tick, its card, and once ticked the person's own entry, which opens its page. */
@Composable
fun SupplementRow(content: Content.Supplement, controls: SupplementControls) {
    val row = content.row
    val open = rememberSaveable { mutableStateOf(false) }
    val tick = { controls.change(SupplementChange.Tick(row.key)) }
    Column {
        Ticked(row.title, row.ticked, controls.ready, { if (content.taken != null) controls.change(SupplementChange.Stop(content.taken.key)) else if (content.confirm != null) open.value = true else tick() }) {
            Opening(row.title, marked = !row.card?.references.isNullOrEmpty(), closed = row.line, start = BESIDE_TICK, opened = open) {
                content.confirm?.let { words ->
                    row.product?.safety.orEmpty().forEach { Text(it, style = MaterialTheme.typography.bodyMedium) }
                    MainButton(words, controls.ready, tick)
                }
                row.card?.let { SuggestionDetails(it) }
            }
        }
        if (content.taken != null && content.day != null) {
            val own = content.taken.name.takeIf { it != row.name }
            Entry(own ?: content.day, content.taken, content.addDose, content.day.takeIf { own != null }, controls.ready) { controls.edit(content.taken, row.name, content.day) }
        }
    }
}

@Composable
fun OwnSupplementRow(content: Content.OtherSupplement, controls: SupplementControls) = content.entry.let { entry ->
    Ticked(entry.name, true, controls.ready, { controls.change(SupplementChange.Stop(entry.key)) }) {
        Entry(entry.name, entry, content.addDose, content.day, controls.ready) { controls.edit(entry, null, content.day) }
    }
}

/** The tick lies over the start of the row, which opens something of its own. */
@Composable
private fun Ticked(name: String, ticked: Boolean, ready: Boolean, change: () -> Unit, row: @Composable () -> Unit) = Box {
    row()
    Checkbox(ticked, { change() }, Modifier.padding(start = 4.dp, top = if (largeText()) 12.dp else 4.dp).semantics { contentDescription = name }, ready)
}

@Composable
private fun Entry(words: String, entry: SupplementEntry, addDose: String?, under: String?, ready: Boolean, open: () -> Unit) =
    Beside(words, entry.dosed() ?: addDose, Modifier.clickable(ready, role = Role.Button, onClick = open).padding(start = BESIDE_TICK - 16.dp), under, opens = R.drawable.chevron_right)

@Composable
fun StoppedRow(content: Content.Stopped, controls: SupplementControls) = Column {
    Beside(content.entry.name, content.entry.dosed() ?: content.line.addDose, under = content.line.day)
    TextButton({ controls.change(SupplementChange.TakeAgain(content.entry.key)) }, Modifier.padding(horizontal = 4.dp), controls.ready, contentPadding = PaddingValues(12.dp)) {
        Text(content.line.action, style = MaterialTheme.typography.bodyLarge)
    }
}
