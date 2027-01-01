package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.record.Seen

class MoveSource(val row: String, val day: String, val title: String, val seen: Seen, val changed: String)

sealed interface MoveView {
    data object Initial : MoveView
    class Reading(val previous: MoveTestAnswer?, val due: Long) : MoveView
    data object Unavailable : MoveView
    class Ready(val answer: MoveTestAnswer, val due: Long) : MoveView
    class Said(val answer: MoveTestAnswer) : MoveView
}

sealed interface MoveAction : ValuesEvent {
    data object Calendar : MoveAction
    data object Back : MoveAction
    class Pick(val day: String, val due: Long) : MoveAction
    class Preview(val reading: MoveView.Reading, val answer: MoveTestAnswer?) : MoveAction
    class Said(val ready: MoveView.Ready) : MoveAction
    class Choose(val id: String, val keep: String) : MoveAction
    data object Press : MoveAction
    class Finished(val revision: Int, val result: MoveResult) : MoveAction
    class Refresh(val record: OpenRecord) : MoveAction
}

val Values.Moving.view get() = flow.panelOrNull?.view ?: MoveView.Initial

val Values.Moving.answer get() = when (val v = view) {
    is MoveView.Ready -> v.answer
    is MoveView.Said -> v.answer
    else -> null
}

val Values.Moving.canMove get() = flow is MoveFlow.Open &&
    (answer as? MoveTestAnswer.Preview)?.clashes?.all { flow.panel.answers[it.heldId] in setOf("held", "moving") } == true

fun Values.Moving.on(event: ValuesEvent): Pair<Values, ValuesEffect?> {
    fun stay(next: Values = this) = next to null
    fun close(words: String? = null) = stay(Values.Idle(words, source.row, revision))
    val view = this.view
    fun MoveFlow.Open.show(read: MoveView) = this@on.copy(flow = copy(panel = panel.copy(view = read)))
    fun read(next: MoveFlow, reading: MoveView.Reading): Pair<Values, ValuesEffect?> {
        if (next !is MoveFlow.Open) return stay()
        return next.show(reading) to ValuesEffect.Preview(next.panel, reading)
    }
    if (flow is MoveFlow.Calendar && (event is MoveAction.Refresh || event is MoveAction.Preview)) {
        val (next, effect) = copy(flow = flow.previous).on(event)
        return (if (next is Values.Moving) next.copy(flow = MoveFlow.Calendar(next.flow)) else next) to effect
    }
    if (flow is MoveFlow.Saving) {
        if (event !is MoveAction.Finished || event.revision != revision) return stay()
        val next = transition(flow, MoveEvent.Landed(flow.opened, event.result))
        val plan = answer as MoveTestAnswer.Preview
        return when (event.result) {
            MoveResult.Saved -> stay(Values.Moved(plan.success, source.row, plan.to, revision))
            MoveResult.NotConfirmed -> close(SharedWords.NOT_CONFIRMED)
            MoveResult.Changed -> close(source.changed)
            is MoveResult.Failure -> read(next, MoveView.Reading(plan, 0))
        }
    }
    return when (event) {
        ValuesEvent.Closed -> close()
        MoveAction.Calendar -> if (flow is MoveFlow.Calendar) stay() else stay(copy(flow = MoveFlow.Calendar(flow)))
        MoveAction.Back -> if (flow is MoveFlow.Calendar) stay(copy(flow = flow.previous)) else stay()
        is MoveAction.Pick -> {
            val before = (flow as? MoveFlow.Calendar)?.previous ?: flow
            val next = transition(before, MoveEvent.Pick(source.day, event.day))
            if (before == next && (answer != null || view is MoveView.Reading)) stay(copy(flow = before))
            else read(next, MoveView.Reading(null, event.due))
        }
        is MoveAction.Refresh -> {
            val seen = event.record.seen
            when {
                source.seen.erase != seen.erase || source.seen.session != seen.session -> close(source.changed)
                view is MoveView.Reading -> read(flow, MoveView.Reading(view.previous, view.due))
                else -> read(flow, MoveView.Reading(answer, (view as? MoveView.Ready)?.due ?: 0))
            }
        }
        is MoveAction.Preview -> {
            if (view !== event.reading || flow !is MoveFlow.Open) return stay()
            val previous = event.reading.previous as? MoveTestAnswer.Preview
            val plan = event.answer as? MoveTestAnswer.Preview
            val changed = previous?.rows != plan?.rows || previous?.clashes != plan?.clashes
            val next = if (flow.panel.answers.isEmpty() || !changed) flow else
                transition(transition(flow, MoveEvent.Close), MoveEvent.Pick(flow.panel.from, flow.panel.to))
            val result = event.answer
            val shown = when {
                result !is MoveTestAnswer.Preview && result !is MoveTestAnswer.Invalid && result !is MoveTestAnswer.Changed -> MoveView.Unavailable
                event.reading.due == 0L -> MoveView.Said(result)
                else -> MoveView.Ready(result, event.reading.due)
            }
            stay((next as MoveFlow.Open).show(shown))
        }
        is MoveAction.Said -> if (view === event.ready && flow is MoveFlow.Open) stay(flow.show(MoveView.Said(event.ready.answer))) else stay()
        is MoveAction.Choose -> {
            val plan = answer as? MoveTestAnswer.Preview ?: return stay()
            if (plan.clashes.none { it.heldId == event.id }) stay()
            else stay(copy(flow = transition(flow, MoveEvent.Answer(event.id, event.keep))))
        }
        MoveAction.Press -> if (canMove && flow is MoveFlow.Open) {
            copy(flow = transition(flow, MoveEvent.Press)) to ValuesEffect.Move(this)
        } else stay()
        else -> stay()
    }
}
