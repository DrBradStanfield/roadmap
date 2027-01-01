package com.drstanfield.healthroadmap.upload

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.*
import com.drstanfield.healthroadmap.ui.DayDialog
import com.drstanfield.healthroadmap.ui.LocalDates
import com.drstanfield.healthroadmap.ui.LocalSync
import java.time.LocalDate
import kotlinx.serialization.json.*

internal sealed interface Panel {
    data class Document(val id: String) : Panel
    data object Sure : Panel
    data object Files : Panel
    data object NotSaved : Panel
    data class Calendar(val id: String) : Panel
}

internal fun transition(open: Set<Panel>, tap: Panel) = when {
    tap in open -> open - tap
    tap is Panel.Calendar -> open.filterNot { it is Panel.Calendar }.toSet() + tap
    else -> open + tap
}

internal class ReviewControls {
    val titles = mutableStateMapOf<String, String>()
    var open by mutableStateOf(emptySet<Panel>())
        private set
    fun tap(panel: Panel) { open = transition(open, panel) }
}

internal val UploadView.supported get() = sections.none { it is UploadViewSection.Unknown } &&
    letters.orEmpty().all { letter -> documents?.rows?.any { it.fileId == letter.fileId } == true }

internal typealias Choose = (String, JsonObject) -> Unit

@Composable
internal fun UploadReview(
    page: UploadView, controls: ReviewControls, close: String, choose: Choose,
    stop: () -> Unit, retry: () -> Unit, save: (Map<String, String>) -> Unit, finish: () -> Unit,
    bodies: Map<String, UploadLetterFields>, unsupported: String, decline: String? = null, declined: () -> Unit = {},
) {
    val editable = page.editable != false
    val done = page.done
    LazyColumn(Modifier.testTag("upload.review"), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (done == null) {
            item {
                Heading(page.summary)
                Lines(page.alreadySaved, page.refused)
                page.progress?.let {
                    Lines(it.line, it.zip)
                    LinearProgressIndicator(progress = { it.done.toFloat() / maxOf(it.total, 1L) })
                    page.stop?.let { action -> Button(stop) { Text(action.label) } }
                }
            }
        } else item {
            Heading(done.line)
            LocalSync.current?.let { sync ->
                if (sync.status.status == "saving" || sync.status.status == "problem") sync.detail?.let { Text(it) }
            }
            Lines(done.archived, done.unstored)
            for (line in done.skipped.orEmpty() + done.notSaved.orEmpty()) Text(line)
        }
        for (section in page.sections) {
            if (done != null && section !is UploadViewSection.NotSaved) continue
            when (section) {
                is UploadViewSection.Undated -> item("day:${section.fileId}") {
                    Heading(section.title)
                    Text(section.name)
                    val calendar = Panel.Calendar("day:${section.fileId}")
                    val day = section.chosen
                    Button({ controls.tap(calendar) }, enabled = editable) {
                        Text(if (day == null) section.choose ?: section.label else "${section.label} ${LocalDates.current.day(day)}")
                    }
                    if (calendar in controls.open && editable) {
                        DayDialog(day?.let { LocalDate.parse(it) }, close, { controls.tap(calendar) }, page.doneLabel) {
                            controls.tap(calendar)
                            choose(section.fileId, buildJsonObject { put("testDay", it.toString()) })
                        }
                    }
                }
                is UploadViewSection.Unsure -> {
                    item { Heading(section.title) }
                    items(section.rows) { ValueRow(it, editable, choose) }
                    item { Text(section.footer) }
                }
                is UploadViewSection.Failed -> {
                    item { Heading(section.title) }
                    items(section.rows) { Lines(it.name, it.line) }
                    section.retry?.let { item { Button(retry, enabled = editable) { Text(it) } } }
                }
                is UploadViewSection.NotSaved -> {
                    item { TextButton({ controls.tap(Panel.NotSaved) }) { Text(section.title) } }
                    if (Panel.NotSaved in controls.open) items(section.lines + section.footer) { Text(it) }
                }
                is UploadViewSection.Unknown -> Unit
            }
        }
        if (done == null) {
            val rows = ReviewDocuments(page, controls, close, choose)
            for (fit in page.fits.orEmpty()) {
                item("fit:${fit.fileId}") {
                    page.files.rows.firstOrNull { it.fileId == fit.fileId }?.let { Text(it.name) }
                    rows.Screening(fit, "fit")
                }
            }
            items(page.notices) { Lines(it.name, it.line) }
            page.sure?.let { sure ->
                val expanded = Panel.Sure in controls.open
                item {
                    Text(sure.line)
                    TextButton({ controls.tap(Panel.Sure) }) { Text(if (expanded) sure.hide ?: sure.showAll else sure.showAll) }
                }
                if (expanded) items(sure.rows) { ValueRow(it, editable, choose) }
            }
            page.documents?.let { documents ->
                item { Heading(documents.line) }
                for (doc in documents.rows) {
                    val id = doc.fileId
                    val letter = page.letters?.firstOrNull { it.fileId == id }
                    item("doc:$id") { rows.Document(doc, documents, letter, bodies[id]) }
                    if (letter != null) item("letter:$id") { rows.Screening(letter, "letter") }
                }
            }
        }
        item { TextButton({ controls.tap(Panel.Files) }) { Text(page.files.row) } }
        if (Panel.Files in controls.open) items(page.files.rows) { Lines(it.name, it.status) }
        item {
            if (done != null) Button(finish) { Text(page.doneLabel ?: close) }
            else {
                if (!page.supported) Text(unsupported)
                Button({ save(controls.titles.toMap()) }, enabled = page.supported && page.save.enabled) {
                    Text(page.save.label)
                }
                Lines(page.save.why, page.save.error)
                if (decline != null) TextButton(declined, enabled = page.closeEnabled != false) { Text(decline) }
            }
        }
    }
}

@Composable
private fun Heading(label: String) = Text(label, style = MaterialTheme.typography.titleMedium)

@Composable
private fun Lines(vararg lines: String?) {
    for (line in lines) if (line != null) Text(line)
}

@Composable
private fun ValueRow(row: UploadViewValueRow, editable: Boolean, choose: Choose) {
    val replace = row.replace
    val held = row.replaces
    val replacing = replace != null && held != null
    val checked = if (replacing) row.replacing == true else row.ticked
    val change = Modifier.fillMaxWidth().toggleable(checked, editable, Role.Checkbox) { on ->
        choose(row.fileId, buildJsonObject {
            if (replacing) {
                put("replace", row.ref)
                put("correctsId", if (on) held else null)
            } else {
                put("tick", row.ref)
                put("on", on)
            }
        })
    }
    val normal = !replacing && row.conflict == null
    Row(if (normal) change else Modifier) {
        Column(Modifier.weight(1f)) {
            Heading(row.label)
            Lines(row.value?.let { listOfNotNull(it, row.unit).joinToString(" ") },
                row.dayLine, row.question, row.unitNote, row.copy, row.conflict, row.error)
        }
        if (normal) Checkbox(checked, null, enabled = editable)
    }
    if (replace != null && held != null) {
        Lines(row.held)
        Row(change.semantics { contentDescription = row.replaceLabel ?: replace }) {
            Text(replace, Modifier.weight(1f))
            Checkbox(checked, null, enabled = editable)
        }
    }
}
