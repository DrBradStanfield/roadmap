package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.bridge.ScreenAnswer

/** What one line of the engine's layout must show: `name` once and in its place, `more` beside or under it. */
internal class Words(val name: String, val more: List<String> = emptyList())

/** My health from the title down, read from the engine's answer alone, never from the app's own lines. */
internal fun wordsOf(screen: ScreenAnswer): List<Words> {
    val layout = checkNotNull(screen.layout)
    val data = screen.myData
    val labels = data.topicLabels.orEmpty().associateBy { it.topic }
    val top = listOfNotNull("My health", data.firstDue?.text) + layout.shortcuts.map { labels.getValue(it).shortcut } +
        listOfNotNull(data.unreadableNote, layout.notice?.title, layout.notice?.text, layout.notice?.action)
    val topics = layout.topics.flatMap { topic ->
        val drawn = topic.groups.flatMap { group ->
            val lines = group.lines.flatMap { it.words(screen) }
            if (lines.isEmpty()) lines else listOfNotNull(group.heading, group.badge).map(::Words) + lines + listOfNotNull(group.foot).map(::Words)
        }
        if (drawn.isEmpty()) drawn else listOf(Words(labels.getValue(topic.id).title)) + drawn
    }
    return top.map(::Words) + topics + listOfNotNull(layout.disclaimer.replace("**", ""), layout.fdaLine).map(::Words)
}

private fun HealthLayoutLine.words(screen: ScreenAnswer): List<Words> {
    val data = screen.myData
    fun words(name: String, vararg more: String?) = listOf(Words(name, more.filterNotNull()))
    return when (this) {
        is HealthLayoutLine.Row -> data.rows.single { it.id == id }.let { words(it.label, target, it.latest?.value ?: "Add".takeIf { _ -> it.metric != "blood_pressure" }) }
        is HealthLayoutLine.Derived -> when (id) {
            "whtr" -> checkNotNull(data.whtr).let { words(it.label, it.target, it.latest?.value) }
            "egfr" -> words(checkNotNull(label), target, data.egfr?.value)
            else -> screen.plan.tiles.orEmpty().single { it.key == id }.let { words(it.label, it.value) }
        }
        is HealthLayoutLine.Suggestion -> words(screen.plan.sections.orEmpty().flatMap { it.cards }.flatMap { it.suggestions }.first { it.id == id }.title)
        is HealthLayoutLine.Question -> words(checkNotNull(screen.plan.questions).cards.single { it.id == id }.label)
        is HealthLayoutLine.Screening -> words(title, summary, due, line, add)
        is HealthLayoutLine.Medicine -> data.medicines.orEmpty().single { it.key == id }.let { words(it.label, it.summary ?: add) }
        is HealthLayoutLine.Supplement -> listOfNotNull(heading).map(::Words) + if (source == "list") {
            val list = checkNotNull(data.supplements.list)
            words((list.rows + list.group?.rows.orEmpty()).single { it.key == id }.title, day, addDose)
        } else {
            words(data.supplements.active.single { it.key == id }.name, day, addDose)
        }
        is HealthLayoutLine.Stopped -> listOfNotNull(heading).map(::Words) + words(data.supplements.stopped.single { it.key == id }.name, day, action, addDose)
        is HealthLayoutLine.Action -> words(label)
        is HealthLayoutLine.Slot -> listOfNotNull(data.screeningNote.takeIf { id == "screeningNote" }).map(::Words)
        is HealthLayoutLine.Unknown -> emptyList()
    }
}
