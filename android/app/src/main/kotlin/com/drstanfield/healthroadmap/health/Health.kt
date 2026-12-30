package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.FormGroup
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.bridge.ScreeningHistoryEntry
import com.drstanfield.healthroadmap.bridge.StatTile
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.SupplementListRow
import com.drstanfield.healthroadmap.bridge.TopicLabel

/** My health as drawn, top to bottom. */
class Health(val screen: ScreenAnswer, val lines: List<Line>) {
    fun lineOf(key: String): Int = lines.indexOfFirst { it.key == key }
}

/** One row of the list: its words, the topic whose colour is behind it, and its place in a white card. */
data class Line(val content: Content, val topic: TopicLabel?, val part: Part) {
    val key: String get() = content.key
}

enum class Part {
    BARE, WHOLE, TOP, MIDDLE, BOTTOM;

    val opens get() = this == WHOLE || this == TOP
    val closes get() = this == WHOLE || this == BOTTOM

    companion object {
        fun of(index: Int, count: Int): Part = when {
            count == 1 -> WHOLE
            index == 0 -> TOP
            index == count - 1 -> BOTTOM
            else -> MIDDLE
        }
    }
}

sealed interface Content {
    val key: String

    data object Title : Content {
        override val key = "title"
    }

    data class Due(val screening: String, val text: String) : Content {
        override val key get() = "due"
    }

    data class Shortcuts(val topics: List<TopicLabel>) : Content {
        override val key get() = "shortcuts"
    }

    data class Heading(val topic: TopicLabel) : Content {
        override val key get() = headingKey(topic.topic)
    }

    /** `under` is the engine's line below the name. */
    data class Value(val place: String, val row: MyDataRow, val under: String?) : Content {
        override val key get() = "$place.${row.id}"
    }

    /** A number the plan worked out, which opens the row it came from. */
    data class Derived(val tile: StatTile, val opens: MyDataRow) : Content {
        override val key get() = "tile.${tile.key}"
    }

    data class Card(val suggestion: Suggestion, val question: QuestionCard?) : Content {
        override val key get() = "card.${suggestion.id}"
    }

    data class Question(val card: QuestionCard) : Content {
        override val key get() = "question.${card.id}"
    }

    data class Screening(
        val group: FormGroup,
        val title: String,
        val tests: List<ScreeningHistoryEntry>,
        val due: String?,
        val suggestions: List<Suggestion>,
        val measures: List<MyDataRow>,
    ) : Content {
        override val key get() = screeningKey(group.id)
    }

    data class Medicine(val row: RecordMedicineRow) : Content {
        override val key get() = "medicine.${row.key}"
    }

    data class Supplement(val row: SupplementListRow, val taken: SupplementEntry?) : Content {
        override val key get() = "supplement.${row.key}"
    }

    data class OtherSupplement(val entry: SupplementEntry) : Content {
        override val key get() = "taken.${entry.key}"
    }

    data class GroupTitle(val text: String) : Content {
        override val key get() = "group.$text"
    }

    data class Note(val place: String, val text: String) : Content {
        override val key get() = "note.$place"
    }

    data class Foot(val topic: String) : Content {
        override val key get() = "foot.$topic"
    }

    companion object {
        fun headingKey(topic: String) = "topic.$topic"
        fun screeningKey(screening: String) = "screening.$screening"
    }
}

/** The row's id in the engine's own references (`planRows`): a lab series is `lab:<key>`. */
val MyDataRow.id: String get() = series?.let { "$it:$metric" } ?: metric

val LibraryLink.words: String get() = label ?: title
