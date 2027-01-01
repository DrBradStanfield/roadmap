package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import kotlinx.serialization.Serializable

@Serializable
class TourPlan(val saves: Int, val visible: Int, val tips: List<Tip>)

@Serializable
class Tip(val step: String, val line: String, val counter: String, val spoken: String, val next: String, val skip: String?, val rows: List<String>, val topic: String) {
    fun anchor(health: Health): Int = when (step) {
        "snapshot" -> {
            val drawn = rows.mapNotNull { metric ->
                health.lines.indexOfFirst { (it.content as? Content.Value)?.opens?.metric == metric }.takeIf { it >= 0 }
            }
            drawn.firstOrNull { (health.lines[it].content as Content.Value).opens.latest != null } ?: drawn.firstOrNull() ?: -1
        }
        "foundation" -> health.lines.indexOfFirst { it.topic?.topic == topic && it.content is Content.Card }
        else -> health.heading(topic)
    }
}

sealed interface Tour {
    data object New : Tour
    sealed interface Active : Tour {
        val place: Place
    }
    data class Waiting(override val place: Place) : Active
    data class Bringing(override val place: Place) : Active
    data class Showing(override val place: Place) : Active
    data object Returning : Tour
    data object Done : Tour
}

data class Place(val index: Int, val saves: Int)

sealed interface TourEvent {
    data class Read(val mark: String) : TourEvent
    data object Started : TourEvent
    data object Saved : TourEvent
    data object Erased : TourEvent
    data class AtList(val from: Tour, val action: TipAction, val plan: TourPlan) : TourEvent
}

enum class TipAction { Missing, OffScreen, Visible, Close, Skip, Top }

val Tour.mark: String get() = when (this) {
    Tour.New -> ""
    is Tour.Active -> "${place.index}/${place.saves}"
    else -> "done"
}

fun transition(state: Tour, event: TourEvent): Tour = when (event) {
    is TourEvent.Read -> if (state == Tour.New) restored(event.mark) else state
    TourEvent.Started -> if (state == Tour.New) Tour.Waiting(Place(0, 0)) else state
    TourEvent.Erased -> Tour.New
    TourEvent.Saved -> if (state is Tour.Active) Tour.Waiting(state.place.copy(saves = state.place.saves + 1)) else state
    is TourEvent.AtList -> when {
        event.from !== state -> state
        state == Tour.Returning && event.action == TipAction.Top -> Tour.Done
        state is Tour.Active -> atList(state, event.action, event.plan)
        else -> state
    }
}

private fun restored(mark: String): Tour {
    if (mark.isEmpty()) return Tour.New
    val parts = mark.split('/').map { it.toIntOrNull()?.takeIf { n -> n >= 0 } ?: return Tour.Done }
    return if (parts.size == 2) Tour.Waiting(Place(parts[0], parts[1])) else Tour.Done
}

private fun atList(state: Tour.Active, event: TipAction, plan: TourPlan): Tour {
    val place = state.place
    val tip = plan.tips.getOrNull(place.index) ?: return Tour.Done
    if (place.saves >= plan.saves) return Tour.Done
    val next = if (place.index == plan.tips.lastIndex) Tour.Returning else Tour.Waiting(place.copy(index = place.index + 1))
    return when (event) {
        TipAction.Missing -> next
        TipAction.OffScreen -> Tour.Bringing(place)
        TipAction.Visible -> Tour.Showing(place)
        TipAction.Close -> if (state is Tour.Showing) next else state
        TipAction.Skip -> if (state is Tour.Showing && tip.skip != null) Tour.Returning else state
        else -> state
    }
}
