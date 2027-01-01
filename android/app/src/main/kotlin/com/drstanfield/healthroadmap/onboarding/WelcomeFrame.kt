package com.drstanfield.healthroadmap.onboarding

internal const val SCENE_MS = 3600
internal const val LOOP_MS = 3 * SCENE_MS

internal sealed interface WelcomeFrame {
    data object Still : WelcomeFrame
    data class Numbers(val ms: Int) : WelcomeFrame
    data class Record(val ms: Int) : WelcomeFrame
    data class Privacy(val ms: Int) : WelcomeFrame
}

internal fun welcomeFrame(elapsed: Int): WelcomeFrame {
    val time = elapsed % LOOP_MS
    val ms = time % SCENE_MS
    // No drawing changes during the hold between the last reveal and the exit.
    val frame = if (ms in 1700..3100) 1700 else ms
    return when (time) {
        in 0 until SCENE_MS -> WelcomeFrame.Numbers(frame)
        in SCENE_MS until 2 * SCENE_MS -> WelcomeFrame.Record(frame)
        else -> WelcomeFrame.Privacy(frame)
    }
}
