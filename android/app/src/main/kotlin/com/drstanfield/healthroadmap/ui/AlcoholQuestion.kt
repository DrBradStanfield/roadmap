package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.AlcoholWords
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.onboarding.AboutYou
import com.drstanfield.healthroadmap.onboarding.AboutYouEvent
import com.drstanfield.healthroadmap.onboarding.offered

/** What the alcohol suggestion's Dismiss asks, and what came of it. */
@Composable
fun AlcoholOver(state: AboutYou, words: QuestionWords, send: (AboutYouEvent) -> Unit) = when (state) {
    is AboutYou.Asking -> AskDialog(state.words, words.entryWords.cancel, send)
    is AboutYou.Telling -> MessageDialog(state.words, state.notSaved) { send(AboutYouEvent.Closed) }
    is AboutYou.Showing, is AboutYou.Saving, is AboutYou.Height -> Unit
}

@Composable
private fun AskDialog(words: AlcoholWords, cancel: String, send: (AboutYouEvent) -> Unit) = AlertDialog(
    onDismissRequest = { send(AboutYouEvent.Closed) },
    confirmButton = { TextButton({ send(AboutYouEvent.Closed) }) { Text(cancel) } },
    title = { Text(words.title) },
    text = {
        // A dialog's window has a registry of its own, which Android would keep outside the app.
        CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(8.dp)) {
                Text(words.message, Modifier.padding(bottom = 8.dp))
                for (choice in words.offered) {
                    FilledTonalButton({ send(AboutYouEvent.Chosen(choice)) }, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Text(choice.label, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
        }
    },
)
