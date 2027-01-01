package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunEvent

@Composable
fun FirstRunPages(state: FirstRun, words: QuestionWords, send: (FirstRunEvent) -> Unit, units: suspend () -> String? = { null }) {
    SelectionFeedback((state as? FirstRun.Asking)?.question?.step)
    when (state) {
        FirstRun.Deciding, FirstRun.WaitingForIdle, FirstRun.Done -> Waiting()
        FirstRun.Failed -> Unavailable()
        is FirstRun.Welcome, FirstRun.Starting -> WelcomePage(state, words, units) { send(FirstRunEvent.StartTapped) }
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
}

/** The page's button, always in view, with what went wrong over it. */
@Composable
fun Foot(problem: String?, button: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Problem(problem)
        button()
    }
}
