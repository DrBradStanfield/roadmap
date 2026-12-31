package com.drstanfield.healthroadmap.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.latestBirthMonth
import com.drstanfield.healthroadmap.onboarding.Entry
import com.drstanfield.healthroadmap.onboarding.Question
import com.drstanfield.healthroadmap.onboarding.QuestionEvent
import java.time.Instant

@Composable
fun QuestionStep(question: Question, words: QuestionWords, back: (() -> Unit)?, send: (QuestionEvent) -> Unit) {
    val w = words.questionWords
    val problem = question.problem()
    val page = @Composable { face: Face, title: String, detail: String, answer: @Composable () -> Unit ->
        StepPage(question, words, face, title, detail, problem, back, send, answer)
    }
    when (question.step) {
        OnboardingPlanPage.SEX -> page(Face(R.drawable.person, Color(0xFF0B7A55), Color(0xFF33D18F)), w.sexTitle, w.sexDetail) {
            SexChoice(question.draft.sex, w, !question.busy) { send(QuestionEvent.SexChosen(it)) }
        }
        OnboardingPlanPage.BIRTH -> page(Face(R.drawable.calendar, Color(0xFFFF9500), Color(0xFFFF9F0A)), w.birthTitle, w.birthDetail) {
            val birth = question.draft.birth
            val latest = latestBirthMonth(birth.year ?: 0, Instant.now())
            SideBySide(
                { MonthPicker(w.month, birth.month, latest, !question.busy, it) { month -> send(QuestionEvent.BirthPicked(birth.copy(month = month))) } },
                {
                    YearPicker(w.year, birth.year, words.birthYearMin, !question.busy, it) { year ->
                        send(QuestionEvent.BirthPicked(birth.copy(year = year, month = birth.month?.coerceAtMost(latestBirthMonth(year, Instant.now()).toLong()))))
                    }
                },
            )
        }
        OnboardingPlanPage.HEIGHT -> page(Face(R.drawable.ruler, Color(0xFF30B0C7), Color(0xFF40C8E0)), w.heightTitle, w.heightDetail) { TypedAnswer(question, words, send) }
        OnboardingPlanPage.WEIGHT -> page(Face(R.drawable.topic_weight, Color(0xFF5856D6), Color(0xFF5E5CE6)), w.weightTitle, w.weightDetail) { TypedAnswer(question, words, send) }
        OnboardingPlanPage.HEALTH, OnboardingPlanPage.REVIEW -> Unavailable()
    }
    (question.entry as? Entry.Occupied)?.let {
        AlertDialog(
            onDismissRequest = { send(QuestionEvent.Declined) },
            confirmButton = { TextButton({ send(QuestionEvent.Replaced) }) { Text(words.entryWords.replace) } },
            dismissButton = { TextButton({ send(QuestionEvent.Declined) }) { Text(words.entryWords.cancel) } },
            title = { Text(w.weightOccupied) },
            text = { Text(w.replaceWeight, Modifier.verticalScroll(rememberScrollState())) },
        )
    }
}

/** The engine's words, or the app's own when the engine gave no answer. */
@Composable
fun Question.problem(): String? = when (val entry = entry) {
    is Entry.Waiting -> entry.words
    is Entry.Judged -> entry.words ?: if (entry.answer == null) stringResource(R.string.failed) else entry.answer.message
    Entry.Saving, is Entry.Occupied -> null
}

private class Face(@DrawableRes val drawing: Int, val light: Color, val dark: Color)

@Composable
private fun StepPage(
    question: Question,
    words: QuestionWords,
    face: Face,
    title: String,
    detail: String,
    problem: String?,
    back: (() -> Unit)?,
    send: (QuestionEvent) -> Unit,
    answer: @Composable () -> Unit,
) {
    Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding().padding(bottom = 12.dp)) {
        Box(Modifier.fillMaxWidth().heightIn(min = 56.dp)) { back?.let { PageBar(null, it) } }
        Progress(question.step, words.questionWords.progress)
        val explained = @Composable {
            Text(detail, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        // In large text the words alone fill the screen, so the answer comes before them and the drawing goes.
        val answerFirst = largeText()
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp),
            Arrangement.spacedBy(14.dp),
            Alignment.CenterHorizontally,
        ) {
            if (!answerFirst) Symbol(face.drawing, if (LocalDark.current) face.dark else face.light, 48.dp, Modifier.padding(top = 12.dp))
            Text(title, Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = MaterialTheme.typography.headlineMedium)
            if (!answerFirst) explained()
            Box(Modifier.padding(top = 12.dp)) { answer() }
            if (answerFirst) explained()
        }
        Box(Modifier.padding(horizontal = 24.dp)) {
            Foot(problem) {
                if (question.step != OnboardingPlanPage.SEX) {
                    MainButton(words.questionWords.`continue`, question.canContinue) { send(QuestionEvent.Continued(question.revision)) }
                }
            }
        }
    }
}

private val asked = listOf(OnboardingPlanPage.SEX, OnboardingPlanPage.BIRTH, OnboardingPlanPage.HEIGHT, OnboardingPlanPage.WEIGHT)

@Composable
private fun Progress(step: OnboardingPlanPage, words: String) {
    val place = asked.indexOf(step) + 1
    val spoken = words.replace("{index}", "$place").replace("{count}", "${asked.size}")
    LinearProgressIndicator({ place / asked.size.toFloat() }, Modifier.fillMaxWidth().padding(horizontal = 24.dp).height(4.dp).semantics { contentDescription = spoken })
}
