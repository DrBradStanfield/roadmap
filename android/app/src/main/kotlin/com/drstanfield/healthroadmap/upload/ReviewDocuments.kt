package com.drstanfield.healthroadmap.upload

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.*
import com.drstanfield.healthroadmap.health.shown
import com.drstanfield.healthroadmap.ui.DayDialog
import com.drstanfield.healthroadmap.ui.LocalDates
import com.drstanfield.healthroadmap.ui.DocumentBody
import com.drstanfield.healthroadmap.ui.Picker
import java.time.LocalDate
import kotlinx.serialization.json.*

internal fun documentChange(field: String, value: JsonPrimitive) = buildJsonObject {
    putJsonObject("document") { put(field, value) }
}

internal class ReviewDocuments(
    private val page: UploadView, private val controls: ReviewControls,
    private val close: String, private val choose: Choose,
) {
    private val editable = page.editable != false

    @Composable
    fun Screening(row: UploadViewFit, source: String) {
        val id = row.fileId
        val title = controls.titles[id] ?: page.documents?.rows?.firstOrNull { it.fileId == id }?.title
        val tick = row.screening
        if (tick == null) {
            if (source == "fit") Printed(row)
        } else {
            val enabled = editable && !tick.disabled
            Row(Modifier.fillMaxWidth().toggleable(tick.checked, enabled, Role.Checkbox) {
                choose(id, documentChange("screening", JsonPrimitive(it)))
            }.documentHint(title, row.title, row.printed)) {
                Column(Modifier.weight(1f)) { Printed(row) }
                Checkbox(tick.checked, null, enabled = enabled)
            }
            val label = if (row.day != null && row.dayLabel != null) "${row.dayLabel} ${LocalDates.current.day(row.day)}" else row.pickerLine
            if (label != null) Day(id, source, row.day, label, title)
            tick.result?.let { result ->
                val picked = result.options.firstOrNull { it.value == result.value }
                Picker(result.label, picked, result.options, null, { it.label }, "", editable,
                    Modifier.documentHint(title, result.label, picked?.label), Int.MAX_VALUE) {
                    choose(id, documentChange("result", JsonPrimitive(it.value)))
                }
                result.hint?.let { Text(it) }
            }
        }
        row.line?.let { Text(it) }
    }

    @Composable
    private fun Printed(row: UploadViewFit) {
        Text(row.title, style = MaterialTheme.typography.titleMedium)
        row.printed?.let { Text(it) }
    }

    @Composable
    fun Document(doc: UploadViewDocument, group: UploadViewDocuments, letter: UploadViewFit?, body: UploadLetterFields?) {
        val id = doc.fileId
        val panel = Panel.Document(id)
        val day = doc.day.takeIf { doc.dateKnown }
        val date = day?.let { LocalDates.current.day(it) } ?: doc.date
        val draft = controls.titles[id] ?: doc.title
        TextButton({ controls.tap(panel) }) {
            Column(Modifier.fillMaxWidth()) {
                Text(draft.ifEmpty { doc.title })
                Text(doc.kind)
                Text(date)
            }
        }
        if (panel !in controls.open) return
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(draft, { controls.titles[id] = it }, Modifier.fillMaxWidth(),
                enabled = editable, label = { Text(doc.title) })
            if (doc.kindKey != null) group.kinds?.let { kinds ->
                Picker(doc.kind, kinds.firstOrNull { it.key == doc.kindKey }, kinds, null,
                    { it.word }, doc.kind, editable, Modifier.fillMaxWidth(), Int.MAX_VALUE) {
                    choose(id, documentChange("kind", JsonPrimitive(it.key)))
                }
            }
            val label = if (day == null) group.setDate else date
            if (letter?.screening == null && label != null) Day(id, "date", day, label, draft)
            if (day != null) group.removeDate?.let {
                TextButton({ choose(id, documentChange("date", JsonNull)) }, enabled = editable) { Text(it) }
            }
            if (body != null) DocumentBody(ShelfDocument(id, doc.title, doc.kind, doc.day, body.contentMd, body.blocks).shown)
        }
    }

    @Composable
    private fun Day(id: String, source: String, day: String?, label: String, title: String?) {
        val panel = Panel.Calendar("$source:$id")
        Button({ controls.tap(panel) }, Modifier.documentHint(title, label), enabled = editable) { Text(label) }
        if (editable && panel in controls.open) {
            DayDialog(day?.let { LocalDate.parse(it) }, close, { controls.tap(panel) }, page.doneLabel) {
                controls.tap(panel)
                choose(id, documentChange("date", JsonPrimitive(it.toString())))
            }
        }
    }
}

private fun Modifier.documentHint(title: String?, vararg words: String?) = semantics {
    if (!title.isNullOrEmpty()) contentDescription = (words.filterNotNull() + title).joinToString(", ")
}
