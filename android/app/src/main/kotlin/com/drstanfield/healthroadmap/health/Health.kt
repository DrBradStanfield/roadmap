package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.FirstDue
import com.drstanfield.healthroadmap.bridge.FormGroup
import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.bridge.HealthLayoutNotice
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.bridge.SupplementListRow
import com.drstanfield.healthroadmap.bridge.SupplementListWords
import com.drstanfield.healthroadmap.bridge.SupplementSaved
import com.drstanfield.healthroadmap.bridge.TopicLabel
import com.drstanfield.healthroadmap.engine.ResolvedWords
import java.math.BigDecimal

/** My health as drawn, top to bottom. */
class Health(val screen: ScreenAnswer, val lines: List<Line>, val words: ResolvedWords? = null) {
    /** Which erase the record is from. Another one is another record: nothing drawn over the first belongs to it. */
    val erase: String get() = screen.erase.orEmpty()

    fun heading(topic: String): Int = lines.indexOfFirst { (it.content as? Content.Heading)?.topic?.topic == topic }
    fun screening(id: String): Int = lines.indexOfFirst { (it.content as? Content.Screening)?.line?.id == id }
}

data class Line(val content: Content, val topic: TopicLabel?, val part: Part, val label: String? = null, val badge: String? = null, val category: String? = null) {
    val key: String get() = "${topic?.topic.orEmpty()}.${content.key}"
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

/** A measure as My health lists it, in the engine's words. `day` is YYYY-MM-DD. */
data class Reading(
    val label: String,
    val target: String?,
    val value: String?,
    val unit: String,
    val day: String?,
    val previous: String? = null,
    val trend: List<Double> = emptyList(),
) {
    companion object {
        fun of(row: MyDataRow, target: String? = null) =
            Reading(row.label, target ?: row.target, row.latest?.value, row.unit, row.latest?.day, row.previous, row.trend.orEmpty())
    }
}

sealed interface Content {
    val key: String

    data object Title : Content {
        override val key = "title"
    }

    data class Due(val due: FirstDue) : Content {
        override val key get() = "due"
    }

    data class Shortcuts(val topics: List<TopicLabel>) : Content {
        override val key get() = "shortcuts"
    }

    data class Notice(val notice: HealthLayoutNotice) : Content {
        override val key get() = "notice"
    }

    data class Heading(val topic: TopicLabel) : Content {
        override val key get() = "heading"
    }

    /** `opens` is the row whose page a tap shows, which for a worked-out number is not its own. The trend has the colour of `tinted`. */
    data class Value(val id: String, val reading: Reading, val opens: MyDataRow, val tinted: MyDataRow = opens) : Content {
        override val key get() = "value.$id"
    }

    data class Card(val suggestion: Suggestion, val question: QuestionCard?) : Content {
        override val key get() = "card.${suggestion.id}"
    }

    data class Question(val card: QuestionCard) : Content {
        override val key get() = "question.${card.id}"
    }

    data class Screening(
        val line: HealthLayoutLine.Screening,
        val group: FormGroup,
        val suggestions: List<Suggestion>,
        val measure: MyDataRow?,
    ) : Content {
        override val key get() = "screening.${line.id}"
    }

    data class Medicine(val row: RecordMedicineRow, val add: String?) : Content {
        override val key get() = "medicine.${row.key}"
    }

    /** `taken` is the person's own entry, once ticked. `tick` is what a tick saves. With `confirm` the card opens first, and its button says this. */
    data class Supplement(val row: SupplementListRow, val day: String?, val taken: SupplementEntry?, val addDose: String?, val tick: SupplementSaved?, val confirm: String?, val words: SupplementListWords? = null) : Content {
        override val key get() = "supplement.${row.key}"
    }

    data class OtherSupplement(val entry: SupplementEntry, val day: String?, val addDose: String?) : Content {
        override val key get() = "taken.${entry.key}"
    }

    data class Stopped(val entry: SupplementEntry, val line: HealthLayoutLine.Stopped) : Content {
        override val key get() = "stopped.${entry.key}"
    }

    data class Action(val line: HealthLayoutLine.Action) : Content {
        override val key get() = "action.${line.id}"
    }

    /** Heads the scan results, or the other documents. */
    data class Shelf(val scans: Boolean) : Content {
        override val key get() = "documents.${if (scans) "scans" else "others"}"
    }

    /** `place` is its own in its list: an old record may hold two rows with one id. */
    data class Document(val document: ShelfDocument, val scan: Boolean, val place: Int) : Content {
        override val key get() = "document.$scan.$place.${document.id}"
    }

    data class Note(val place: String, val text: String) : Content {
        override val key get() = "note.$place"
    }

    data object Sleep : Content { override val key = "liveMetrics" }

    data object Fitness : Content {
        override val key = "liveMetrics"
    }

    data object Foot : Content {
        override val key = "foot"
    }
}

/** The row's id in the engine's own references (`planRows`): a lab series is `lab:<key>`. */
val MyDataRow.id: String get() = series?.let { "$it:$metric" } ?: metric

val LibraryLink.words: String get() = label ?: title

/** As the iPhone's `doseText` writes a number: "30", never "30.0". */
fun Double.plain(): String = BigDecimal.valueOf(this).stripTrailingZeros().toPlainString()
