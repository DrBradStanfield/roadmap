package com.drstanfield.healthroadmap.figures

/** Where a drawing's loop is. `run` counts the plays from 1. */
sealed interface FigurePlayback {
    val run: Int

    data object Ready : FigurePlayback {
        override val run = 1
    }

    data class Playing(override val run: Int, val segment: Int) : FigurePlayback
    data class Resting(override val run: Int) : FigurePlayback
    data class Paused(override val run: Int) : FigurePlayback

    /** Off screen. It starts afresh when it comes back. */
    data class Away(override val run: Int) : FigurePlayback
    data class Showing(val step: Int, override val run: Int) : FigurePlayback

    val markedStep: Int?
        get() = when (this) {
            is Playing -> segment
            is Showing -> step
            else -> null
        }

    companion object {
        const val REST_MS = 2_000L
    }
}

sealed interface PlaybackEvent {
    data class Appeared(val reduceMotion: Boolean) : PlaybackEvent
    data object Left : PlaybackEvent
    data class Finished(val run: Int, val segment: Int) : PlaybackEvent
    data class Rested(val run: Int) : PlaybackEvent
    data object Pressed : PlaybackEvent
    data class Tapped(val step: Int, val reduceMotion: Boolean) : PlaybackEvent
}

/** health-core's `playback.ts`, held to `figure-playback-cases.json`. */
fun FigurePlayback.on(event: PlaybackEvent, segments: Int): FigurePlayback {
    val again = FigurePlayback.Playing(run + 1, 0)
    return when (event) {
        is PlaybackEvent.Appeared -> when {
            this !is FigurePlayback.Ready && this !is FigurePlayback.Away -> this
            event.reduceMotion -> FigurePlayback.Paused(run)
            this is FigurePlayback.Ready -> FigurePlayback.Playing(run, 0)
            else -> again
        }
        PlaybackEvent.Left -> if (this is FigurePlayback.Playing || this is FigurePlayback.Resting) FigurePlayback.Away(run) else this
        is PlaybackEvent.Finished -> when {
            this != FigurePlayback.Playing(event.run, event.segment) -> this
            event.segment + 1 < segments -> FigurePlayback.Playing(run, event.segment + 1)
            else -> FigurePlayback.Resting(run)
        }
        is PlaybackEvent.Rested -> if (this == FigurePlayback.Resting(event.run)) again else this
        PlaybackEvent.Pressed -> when (this) {
            is FigurePlayback.Playing, is FigurePlayback.Resting -> FigurePlayback.Paused(run)
            is FigurePlayback.Paused, is FigurePlayback.Showing -> again
            else -> this
        }
        is PlaybackEvent.Tapped -> when {
            (this as? FigurePlayback.Showing)?.step != event.step -> FigurePlayback.Showing(event.step, run)
            event.reduceMotion -> FigurePlayback.Paused(run)
            else -> again
        }
    }
}

/** How far through the play the drawing is when this state starts. `ends` are the segments'. */
fun FigurePlayback.start(ends: List<Double>): Double = when (this) {
    FigurePlayback.Ready -> 0.0
    is FigurePlayback.Playing -> if (segment == 0) 0.0 else ends[segment - 1]
    is FigurePlayback.Showing -> ends.getOrElse(step) { 1.0 }
    is FigurePlayback.Resting, is FigurePlayback.Paused, is FigurePlayback.Away -> 1.0
}
