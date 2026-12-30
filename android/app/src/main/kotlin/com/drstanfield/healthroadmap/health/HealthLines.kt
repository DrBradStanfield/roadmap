package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.bridge.MyData
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.PlanCard
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.QuestionPlacement
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.bridge.TopicLabel
import com.drstanfield.healthroadmap.health.Content.Card
import com.drstanfield.healthroadmap.health.Content.Question

/**
 * Lays the engine's answer out in the engine's order. A list goes under the topic that has its name, and the vitals,
 * which the answer places in no topic, come first.
 */
fun healthOf(screen: ScreenAnswer): Health = Health(screen, HealthLines(screen).all())

private class HealthLines(screen: ScreenAnswer) {
    private val data = screen.myData
    private val plan = screen.plan
    private val lines = mutableListOf<Line>()
    private val rows = data.rows.associateBy { it.id }
    private val questions = plan.questions?.cards.orEmpty().associateBy { it.id }
    private val supplementList = data.supplements.list

    fun all(): List<Line> {
        val topics = data.topicLabels.orEmpty().map { it to topic(it) }.filter { (_, lines) -> lines.isNotEmpty() }
        bare(null, Content.Title)
        data.firstDue?.let { bare(null, Content.Due(it.id, it.text)) }
        bare(null, Content.Shortcuts(topics.map { (label, _) -> label }))
        data.unreadableNote?.let { card(null, listOf(Content.Note("unreadable", it))) }
        plan.error?.let { card(null, listOf(Content.Note("plan", it))) }
        card(null, values(VITALS, data.vitals))
        for ((label, cards) in topics) {
            bare(label, Content.Heading(label))
            lines += cards
            bare(label, Content.Foot(label.topic))
        }
        supplementList?.fdaLine?.let { bare(null, Content.Note("fda", it)) }
        return lines
    }

    private fun bare(topic: TopicLabel?, content: Content) {
        lines += Line(content, topic, Part.BARE)
    }

    private fun card(topic: TopicLabel?, contents: List<Content>) {
        lines += cardLines(topic, contents)
    }

    private fun cardLines(topic: TopicLabel?, contents: List<Content>) =
        contents.mapIndexed { index, content -> Line(content, topic, Part.of(index, contents.size)) }

    private fun topic(label: TopicLabel): List<Line> {
        val cards = plan.topics?.sections.orEmpty().filter { it.topic == label.topic }.flatMap { it.cards }
        val placed = plan.questions?.topics?.get(label.topic) ?: NO_QUESTIONS
        val among = placed.amongCards.mapNotNull(questions::get)
        val above = cards.take(placed.cardsAbove.toInt())

        fun cardsOf(cards: List<PlanCard>) = cards.flatMap { card ->
            cardLines(label, card.suggestions.map { suggestion -> Card(suggestion, among.find { it.suggestionId == suggestion.id }) })
        }
        fun questionsOf(cards: List<QuestionCard>) = cards.flatMap { cardLines(label, listOf(Question(it))) }

        return rowsUnder(label) +
            questionsOf(placed.underRows.mapNotNull(questions::get)) +
            if (label.topic == SUPPLEMENTS && supplementList != null) {
                emptyList()
            } else {
                cardsOf(above) + questionsOf(among.filter { it.suggestionId == null }) + cardsOf(cards.drop(above.size))
            } +
            cardLines(label, data.medicines.orEmpty().filter { it.topic == label.topic }.map(Content::Medicine)) +
            questionsOf(placed.last.mapNotNull(questions::get))
    }

    private fun rowsUnder(label: TopicLabel): List<Line> = when (label.topic) {
        CHOLESTEROL -> cardLines(label, cholesterol())
        BLOOD_TESTS -> cardLines(label, values(BLOOD_TESTS, bloodTests()))
        SCREENING -> screenings(label)
        SUPPLEMENTS -> supplements(label)
        else -> emptyList()
    }

    private fun values(place: String, rows: List<MyDataRow>) =
        rows.map { Content.Value(place, it, if (it.id == WEIGHT) data.planRows?.weightTarget else it.target) }

    private fun bloodTests() = data.bloodTests + listOfNotNull(data.psa.takeIf { data.planRows?.listsPsa == true }) + data.labTests.orEmpty()

    private fun cholesterol(): List<Content> = data.planRows?.cholesterol.orEmpty().mapNotNull { id ->
        val row = rows[id]
        val tile = plan.tiles.orEmpty().find { it.key == id }
        val opens = data.planRows?.nonHdlOpens?.let(rows::get)
        when {
            row != null -> values(CHOLESTEROL, listOf(row)).single()
            tile != null && opens != null -> Content.Derived(tile, opens)
            else -> null
        }
    }

    private fun screenings(label: TopicLabel): List<Line> {
        data.screeningNote?.let { return cardLines(label, listOf(Content.Note("screening", it))) }
        val placed = plan.topics?.screenings.orEmpty().groupBy({ it.group }, { it.suggestions })
        return data.screenings.flatMap { section ->
            cardLines(label, section.groups.map { group ->
                Content.Screening(
                    group = group,
                    title = group.title.ifEmpty { section.title },
                    tests = data.screeningHistory?.get(group.id).orEmpty(),
                    due = data.testDates?.get(group.id),
                    suggestions = placed[group.id].orEmpty().flatten(),
                    measures = group.fields.filterIsInstance<FormField.Measurement>().mapNotNull { rows[it.metric] }.filter { it.latest != null },
                )
            }) + Line(Content.Note(section.id, section.intro), label, Part.BARE)
        }
    }

    private fun supplements(label: TopicLabel): List<Line> {
        val list = supplementList ?: return cardLines(label, data.supplements.active.map(Content::OtherSupplement))
        val active = data.supplements.active.associateBy { it.key }
        val listed = list.rows.map { Content.Supplement(it, active[it.savedKey ?: it.key]) }
        val grouped = list.group?.rows.orEmpty().map { Content.Supplement(it, active[it.savedKey ?: it.key]) }
        return cardLines(label, listed) +
            listOfNotNull(list.group?.let { Line(Content.GroupTitle(it.title), label, Part.BARE) }) +
            cardLines(label, grouped) +
            cardLines(label, list.others.mapNotNull(active::get).map(Content::OtherSupplement)) +
            list.lines.mapIndexed { index, text -> Line(Content.Note("supplements.$index", text), label, Part.BARE) }
    }

    private companion object {
        const val VITALS = "vitals"
        const val WEIGHT = "weight"
        const val CHOLESTEROL = "cholesterol"
        const val BLOOD_TESTS = "bloodTests"
        const val SCREENING = "screening"
        const val SUPPLEMENTS = "supplements"
        val NO_QUESTIONS = QuestionPlacement(emptyList(), emptyList(), 0, emptyList())
    }
}

val MyData.rows: List<MyDataRow> get() = vitals + bloodTests + psa + labTests.orEmpty()

val Suggestion.hasEvidence: Boolean get() = reason != null || !guidelines.isNullOrEmpty() || !references.isNullOrEmpty()
