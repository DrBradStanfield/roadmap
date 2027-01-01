package com.drstanfield.healthroadmap.engineupdates

import com.drstanfield.healthroadmap.BuildConfig
import kotlinx.serialization.Serializable

@Serializable
internal data class Marks(val high: Long = 0, val floor: Long = 0) {
    fun merge(other: Marks) = Marks(maxOf(high, other.high), maxOf(floor, other.floor))

    fun mayStage(version: Long, bundled: Long) = version > maxOf(high, bundled) && version >= floor
}

internal val checkSeconds = BuildConfig.UPDATE_CHECK_SECONDS

internal fun checkInterval(minutes: Double?): Long {
    if (minutes == null || minutes.isNaN()) return checkSeconds
    return (minutes * 60).toLong().coerceIn(checkSeconds, BuildConfig.UPDATE_MAX_MINUTES * 60)
}

@Serializable
internal sealed interface Check {
    @Serializable data object Due : Check
    @Serializable data class Checked(val at: Long) : Check

    fun remaining(now: Long, interval: Long = checkSeconds) = when (this) {
        Due -> 0L
        is Checked -> if (now < at) 0L else (interval - (now - at)).coerceAtLeast(0)
    }
}

@Serializable
internal sealed interface Trial {
    @Serializable data object None : Trial
    @Serializable data class Trying(val version: Long) : Trial
}

internal enum class Comparison { Opened, Failed }

internal sealed interface Event {
    sealed interface Launch : Event
    data object Foreground : Launch
    data object Background : Launch
    data class Confirm(val version: Long) : Event
    data class Refused(val version: Long, val launch: Launch) : Event
    data class RecordFailed(val version: Long, val bundled: Comparison) : Event
    data class Defer(val version: Long) : Event
    data class Checked(val at: Long) : Event
    data class Stage(val manifest: EngineManifest, val at: Long) : Event
}

@Serializable
internal data class Ledger(
    val marks: Marks = Marks(),
    val check: Check = Check.Due,
    val staged: Set<Long> = emptySet(),
    val proven: Set<Long> = emptySet(),
    val bad: Set<Long> = emptySet(),
    val trial: Trial = Trial.None,
) {
    fun transition(event: Event, bundled: Long): Decision = when (event) {
        Event.Foreground -> launch(bundled, bad + listOfNotNull((trial as? Trial.Trying)?.version), Event.Foreground)
        Event.Background -> launch(bundled, bad, Event.Background)
        is Event.Confirm -> Decision(confirm(event.version))
        is Event.Refused -> endTrial(event.version).launch(bundled, bad + event.version, event.launch)
        is Event.RecordFailed -> if (event.bundled == Comparison.Opened && trial == Trial.Trying(event.version) && event.version !in proven) {
            transition(Event.Refused(event.version, Event.Foreground), bundled)
        } else Decision(endTrial(event.version))
        is Event.Defer -> Decision(endTrial(event.version))
        is Event.Checked -> Decision(copy(check = Check.Checked(event.at)))
        is Event.Stage -> with(event.manifest) {
            require(marks.mayStage(version, bundled))
            Decision(this@Ledger.copy(marks = marks.merge(Marks(version, minVersion)), staged = staged + version, check = Check.Checked(event.at)))
        }
    }

    private fun endTrial(version: Long) = if (trial == Trial.Trying(version)) copy(trial = Trial.None) else this

    private fun launch(bundled: Long, failed: Set<Long>, event: Event.Launch): Decision {
        val kept = staged.filterTo(mutableSetOf()) { it > bundled && it >= marks.floor && it !in failed }
        val chosen = (if (event == Event.Background) kept.intersect(proven) else kept).maxOrNull()
        val next = when {
            event == Event.Background -> trial
            chosen == null || chosen in proven -> Trial.None
            else -> Trial.Trying(chosen)
        }
        return Decision(copy(staged = kept, bad = failed, proven = proven.filterTo(mutableSetOf()) { it > bundled }, trial = next), chosen)
    }

    private fun confirm(version: Long): Ledger {
        if (trial !is Trial.Trying || trial.version != version) return this
        val fallback = staged.filter { it < trial.version && it in proven && it !in bad }.maxOrNull()
        val kept = if (fallback == null) staged else staged.filterTo(mutableSetOf()) { it >= fallback }
        return copy(trial = Trial.None, proven = proven + trial.version, staged = kept)
    }
}

internal data class Decision(val ledger: Ledger, val chosen: Long? = null)
