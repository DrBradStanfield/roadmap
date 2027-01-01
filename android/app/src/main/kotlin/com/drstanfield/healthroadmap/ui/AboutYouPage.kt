package com.drstanfield.healthroadmap.ui

import com.drstanfield.healthroadmap.R
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.drstanfield.healthroadmap.engine.filled
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.Export
import com.drstanfield.healthroadmap.RecordExport
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.MyDataProfile
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.latestBirthMonth
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.AboutYouEvent
import com.drstanfield.healthroadmap.onboarding.AboutYouModel
import com.drstanfield.healthroadmap.onboarding.Question
import com.drstanfield.healthroadmap.onboarding.offered
import com.drstanfield.healthroadmap.values.SYSTEMS
import java.time.Instant

@Composable
internal fun AboutYouPage(health: Health, model: AboutYouModel, words: QuestionWords, export: RecordExport, delete: () -> Unit, sections: @Composable () -> Unit) {
    val data = health.screen.myData
    val profile = data.profile
    val state = model.state
    val ready = state is AboutYou.Showing
    SettingsList(words, export, ready, delete) {
        SectionHeading(SharedWords.ABOUT_YOU, R.drawable.about_you, MaterialTheme.colorScheme.primary)
        Surface(Modifier.fillMaxWidth(), RoundedCornerShape(18.dp)) {
            Column(Modifier.padding(vertical = 16.dp), Arrangement.spacedBy(16.dp)) {
                Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(16.dp)) {
                    Text(words.questionWords.sex, style = MaterialTheme.typography.bodyLarge)
                    SexChoice(profile.sex, words.questionWords, ready) { model.send(AboutYouEvent.Picked(EngineEdit.Profile(sex = it))) }
                    val latest = latestBirthMonth(profile.birthYear ?: 0, Instant.now())
                    SideBySide(
                        { YearPicker(SharedWords.BIRTH_YEAR, profile.birthYear, words.birthYearMin, ready, it, SharedWords.NOT_SET) { year -> model.pickYear(year, Instant.now()) } },
                        {
                            MonthPicker(SharedWords.BIRTH_MONTH, profile.birthMonth, latest, ready, it, SharedWords.NOT_SET) { month ->
                                model.send(AboutYouEvent.Picked(EngineEdit.Profile(birthMonth = month.toDouble())))
                            }
                        },
                    )
                }
                Column {
                    Box(Modifier.clickable(ready, onClick = model::openHeight)) { Beside(words.questionWords.height, profile.heightText) }
                    data.alcoholAnswers?.offered?.let { offered ->
                        MenuRow(SharedWords.ALCOHOL, offered[profile.alcohol], offered, profile.alcohol, ready) { model.send(AboutYouEvent.Picked(EngineEdit.Alcohol(it))) }
                    }
                    MenuRow(phoneWord("common.units"), SYSTEMS[data.unitSystem], SYSTEMS, data.unitSystem, ready) { model.send(AboutYouEvent.Picked(EngineEdit.Units(it))) }
                }
            }
        }
        Problem((state as? AboutYou.Showing)?.words)
        sections()
        data.unreadableNote?.let { Quiet(it) }
    }
    if (state is AboutYou.Height) HeightDialog(state.question, profile, words, model::send)
}

@Composable
internal fun SettingsList(words: QuestionWords, export: RecordExport?, ready: Boolean, delete: () -> Unit, sections: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(16.dp), Arrangement.spacedBy(16.dp)) {
        sections()
        SectionHeading(pageWords().record, null, MaterialTheme.colorScheme.onSurfaceVariant)
        InboxSection()
        SyncButton(ready)
        if (export != null) ExportRow(export, ready)
        DeleteRow(words, ready, delete)
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(4.dp)) {
            val sync = LocalSync.current
            if (sync?.earlier != null) Quiet(sync.word(sync.earlier, "earlier"))
            else if (sync == null || sync.status.status == "onPhone") {
                Text(words.phoneWords.place, style = MaterialTheme.typography.bodyLarge)
                Quiet(words.phoneWords.placeDetail)
            } else Quiet(sync.words.getValue("kept"))
        }
    }
}

@Composable
private fun HeightDialog(question: Question, profile: MyDataProfile, words: QuestionWords, send: (AboutYouEvent) -> Unit) {
    val ask = { event: EntryEvent -> send(AboutYouEvent.Asked(event)) }
    val problem = question.entry.problem()
    AlertDialog(
        onDismissRequest = { send(AboutYouEvent.Closed) },
        confirmButton = { TextButton({ ask(EntryEvent.Continued(question.revision)) }, enabled = question.canContinue) { Text(phoneWord("common.save")) } },
        dismissButton = { TextButton({ send(AboutYouEvent.Closed) }, enabled = !question.busy) { Text(phoneWord("common.cancel")) } },
        title = { Text(words.questionWords.height) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(12.dp)) {
                TypedBoxes(question, words, Modifier.fillMaxWidth(), ask)
                if (problem == null) profile.heightText?.let { Quiet(phoneWord("entry.now").filled("value" to it, "unit" to "").trim()) }
                Problem(problem)
            }
        },
    )
}

@Composable
internal fun ExportRow(export: RecordExport, ready: Boolean) {
    val words = pageWords()
    val enabled = ready && (export.state == Export.Idle || export.state == Export.Failed)
    Column(Modifier.padding(horizontal = 16.dp)) {
        if (export.state == Export.Failed) Quiet(words.exportFailed)
        TextButton({ export.start(words.fileName) }, enabled = enabled) {
            Text(if (export.state == Export.Failed) phoneWord("common.retry") else words.exportTitle, style = MaterialTheme.typography.bodyLarge)
        }
        Quiet(words.warning.replace("{file}", words.fileName))
    }
}
