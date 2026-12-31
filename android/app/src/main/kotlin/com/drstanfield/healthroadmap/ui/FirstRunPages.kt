package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent

@Composable
fun FirstRunPages(state: FirstRun, words: QuestionWords, send: (FirstRunEvent) -> Unit) = when (state) {
    FirstRun.Deciding, FirstRun.Done -> Waiting()
    FirstRun.Failed -> Unavailable()
    is FirstRun.Welcome -> WelcomePage(state.words, ready = true) { send(FirstRunEvent.StartTapped) }
    FirstRun.Starting -> WelcomePage(null, ready = false) {}
    is FirstRun.Asking -> {
        BackHandler(state.previous != null) { send(FirstRunEvent.BackTapped(state.question.step)) }
        // The page that slides away keeps its own last state, so its Back and its Continue name a question already left.
        AnimatedContent(
            state,
            transitionSpec = {
                val towards = if (targetState.question.step == initialState.previous) SlideDirection.End else SlideDirection.Start
                slideIntoContainer(towards) togetherWith slideOutOfContainer(towards)
            },
            contentKey = { it.question.step },
            label = "question",
        ) { asked ->
            val back = { send(FirstRunEvent.BackTapped(asked.question.step)) }
            QuestionStep(asked.question, words, back.takeIf { asked.previous != null }) { send(FirstRunEvent.Asked(it)) }
        }
    }
}

@Composable
private fun WelcomePage(problem: String?, ready: Boolean, start: () -> Unit) {
    Column(Modifier.fillMaxSize().navigationBarsPadding().padding(horizontal = 28.dp).padding(bottom = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            Arrangement.spacedBy(20.dp, Alignment.CenterVertically),
            Alignment.CenterHorizontally,
        ) {
            Image(painterResource(R.drawable.logo), contentDescription = null, Modifier.size(100.dp))
            Text(SharedWords.WELCOME, Modifier.semantics { heading() }, textAlign = TextAlign.Center, style = MaterialTheme.typography.headlineLarge)
            Text(SharedWords.EDUCATION, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val sync = LocalSync.current
        Foot(problem) {
            MainButton(SharedWords.START, ready && (sync == null || sync.status.status == "onPhone" && sync.canStart), start)
            if (ready && sync != null) SyncButton(existing = true)
        }
    }
}

/** The page's button, always in view, with what went wrong over it. */
@Composable
fun Foot(problem: String?, button: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Problem(problem)
        button()
    }
}
