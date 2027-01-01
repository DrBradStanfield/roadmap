package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.HealthLayout
import com.drstanfield.healthroadmap.bridge.HealthLayoutGroup
import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.bridge.MyData
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.bridge.TopicLabel

/** The engine's layout with each line's words found. Null when there is no layout, or it names something the answer does not hold. */
fun healthOf(screen: ScreenAnswer): Health? = healthOf(screen, false)

internal fun healthOf(screen: ScreenAnswer, live: Boolean): Health? = try {
    screen.layout?.let { Health(screen, HealthLines(screen, it, live).all()) }
} catch (_: NoSuchElementException) {
    null
}

private class HealthLines(screen: ScreenAnswer, private val layout: HealthLayout, private val live: Boolean) {
    private val data = screen.myData
    private val plan = screen.plan
    private val labels = data.topicLabels.orEmpty().associateBy { it.topic }
    private val rows = data.rows.associateBy { it.id }
    private val tiles = plan.tiles.orEmpty().associateBy { it.key }
    private val questions = plan.questions?.cards.orEmpty().associateBy { it.id }
    private val suggestions = plan.sections.orEmpty().flatMap { it.cards }.flatMap { it.suggestions }.associateBy { it.id }
    private val screenings = data.screenings.flatMap { it.groups }.associateBy { it.id }
    private val medicines = data.medicines.orEmpty().associateBy { it.key }
    private val listed = data.supplements.list?.run { rows + group?.rows.orEmpty() }.orEmpty().associateBy { it.key }
    private val active = data.supplements.active.associateBy { it.key }
    private val stopped = data.supplements.stopped.associateBy { it.key }

    fun all(): List<Line> = listOfNotNull(
        bare(Content.Title),
        data.firstDue?.let { bare(Content.Due(it)) },
        bare(Content.Shortcuts(layout.shortcuts.map(labels::getValue))),
        data.unreadableNote?.let { Line(Content.Note("unreadable", it), null, Part.WHOLE) },
        layout.notice?.let { Line(Content.Notice(it), null, Part.WHOLE) },
    ) + layout.topics.flatMap { topic(labels.getValue(it.id), it.groups) } + shelf(true, data.documents?.scans) + shelf(false, data.documents?.others) + listOfNotNull(
        bare(Content.Note("disclaimer", layout.disclaimer)),
        layout.fdaLine?.let { bare(Content.Note("fda", it)) },
    )

    private fun shelf(scans: Boolean, documents: List<ShelfDocument>?): List<Line> = if (documents.isNullOrEmpty()) emptyList() else
        listOf(bare(Content.Shelf(scans))) + documents.mapIndexed { place, it -> Line(Content.Document(it, scans, place), null, Part.of(place, documents.size)) }

    private fun bare(content: Content, topic: TopicLabel? = null) = Line(content, topic, Part.BARE)

    /** A topic with nothing this app can draw, as Sleep with no watch, is left out whole. */
    private fun topic(label: TopicLabel, groups: List<HealthLayoutGroup>): List<Line> {
        val cards = groups.flatMapIndexed { index, group -> card(label, index, group) }
        return if (cards.isEmpty()) cards else listOf(bare(Content.Heading(label), label)) + cards + bare(Content.Foot, label)
    }

    private fun card(label: TopicLabel, index: Int, group: HealthLayoutGroup): List<Line> {
        val drawn = group.lines.mapNotNull { line -> content(line, label.topic)?.let { line to it } }
        if (drawn.isEmpty()) return emptyList()
        return drawn.mapIndexed { place, (line, content) ->
            val first = place == 0
            Line(content, label, Part.of(place, drawn.size), line.heading ?: group.heading.takeIf { first }, group.badge.takeIf { first }, group.category.takeIf { first })
        } + listOfNotNull(group.foot?.let { bare(Content.Note("under.$index", it), label) })
    }

    private val HealthLayoutLine.heading: String?
        get() = when (this) {
            is HealthLayoutLine.Supplement -> heading
            is HealthLayoutLine.Stopped -> heading
            else -> null
        }

    /** Null for what this app has nothing to draw for: a kind a later engine added, and unavailable slots. */
    private fun content(line: HealthLayoutLine, topic: String): Content? = when (line) {
        is HealthLayoutLine.Row -> rows.getValue(line.id).let { Content.Value(line.id, Reading.of(it, line.target), it) }
        is HealthLayoutLine.Derived -> Content.Value(line.id, derived(line), rows.getValue(line.opens), rows.getValue(if (line.id == "egfr") "creatinine" else line.opens))
        is HealthLayoutLine.Suggestion -> Content.Card(suggestions.getValue(line.id), line.question?.let(questions::getValue))
        is HealthLayoutLine.Question -> Content.Question(questions.getValue(line.id))
        is HealthLayoutLine.Screening -> Content.Screening(
            line,
            screenings.getValue(line.id),
            line.suggestions.map(suggestions::getValue),
            line.row?.let(rows::getValue),
        )
        is HealthLayoutLine.Medicine -> Content.Medicine(medicines.getValue(line.id), line.add)
        is HealthLayoutLine.Supplement -> if (line.source == LIST) {
            val row = listed.getValue(line.id)
            Content.Supplement(row, line.day, row.savedKey?.let(active::getValue), line.addDose, line.tick, if (line.asks == true) data.supplements.list?.words?.confirm ?: missing(line.id) else null, data.supplements.list?.words)
        } else {
            Content.OtherSupplement(active.getValue(line.id), line.day, line.addDose)
        }
        is HealthLayoutLine.Stopped -> Content.Stopped(stopped.getValue(line.id), line)
        is HealthLayoutLine.Action -> Content.Action(line)
        is HealthLayoutLine.Slot -> when (line.id) {
            SCREENING_NOTE -> data.screeningNote?.let { Content.Note(line.id, it) }
            "liveMetrics" -> when {
                !live -> null
                topic == "fitness" -> Content.Fitness
                topic == "sleep" -> Content.Sleep
                else -> null
            }
            else -> null
        }
        is HealthLayoutLine.Unknown -> null
    }

    private fun derived(line: HealthLayoutLine.Derived): Reading = when (line.id) {
        "whtr" -> Reading.of(data.whtr ?: missing(line.id), line.target)
        "egfr" -> (data.egfr ?: missing(line.id)).run { Reading(line.label ?: missing(line.id), line.target, value, unit, day, previous, trend) }
        else -> tiles.getValue(line.id).run { Reading(label, line.target, value, unit, rows.getValue(line.opens).latest?.day) }
    }

    private fun missing(id: String): Nothing = throw NoSuchElementException(id)

    private companion object {
        const val LIST = "list"
        const val SCREENING_NOTE = "screeningNote"
    }
}

val MyData.rows: List<MyDataRow> get() = vitals + bloodTests + psa + labTests.orEmpty()

val Suggestion.hasEvidence: Boolean get() = reason != null || !guidelines.isNullOrEmpty() || !references.isNullOrEmpty()
