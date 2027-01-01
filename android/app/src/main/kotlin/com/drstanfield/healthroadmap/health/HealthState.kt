package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.LibraryFigureKey
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryPage
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.RemovableValue
import com.drstanfield.healthroadmap.bridge.RemoveValueAnswer
import com.drstanfield.healthroadmap.bridge.ScreeningView
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.bridge.StatTile
import com.drstanfield.healthroadmap.figures.Figure
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.StoreState

sealed interface HealthState {
    data object Loading : HealthState

    /** No record is on this phone yet. */
    data object Start : HealthState

    data class Closed(val record: StoreState.Closed, val pages: List<Page> = emptyList()) : HealthState

    /** `pages` lie over My health, the one on screen last. */
    data class Shown(val health: Health, val pages: List<Page> = emptyList()) : HealthState
}

sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data object Failed : Load<Nothing>
    data class Reading<T>(val kept: T?, val details: MeasureDetails) : Load<T>
    data class Unread<T>(val kept: T?, val details: MeasureDetails) : Load<T>
    data class Shown<T>(val value: T) : Load<T>

    companion object {
        fun <T : Any> of(value: T?): Load<T> = if (value == null) Failed else Shown(value)
    }
}

sealed interface Page {
    val key: String

    data class Measure(val row: MyDataRow, val read: Load<MeasureRead> = Load.Loading) : Page {
        override val key get() = "measure.${row.id}"
    }

    /** Every value of a measure, behind its chart. */
    data class AllData(val row: MyDataRow, val read: Load<MeasureRead> = Load.Loading) : Page {
        override val key get() = "allData.${row.id}"
    }

    data class Document(val document: ShelfDocument) : Page {
        override val key get() = "document.${document.id}"
    }

    data class Question(val card: QuestionCard, val guide: LibraryLink? = null) : Page {
        override val key get() = "question.${card.id}"
    }

    /** `seen` is null until the record it is from is read. */
    data class Screening(val content: Content.Screening, val seen: Seen? = null) : Page {
        override val key get() = "screening.${content.line.id}"
    }

    data class Fitness(val metric: String) : Page {
        override val key get() = "fitness.$metric"
    }

    data object AboutYou : Page {
        override val key = "aboutYou"
    }

    data object Delete : Page {
        override val key = "delete"
    }

    /** `view` stands where a screening's guide gives Dr Brad's view. */
    data class Guide(val link: LibraryLink, val view: ScreeningView? = null, val read: Load<GuideRead> = Load.Loading) : Page {
        override val key get() = "guide.${link.id}"
    }
}

/** One value a page can remove, with the question that asks first. `page` is its test's row, and `seen` what that page showed. */
class Removal(val page: String, val value: RemovableValue, val words: RemoveValueAnswer.Offer, val seen: Seen)

/** A measure's page. `removals` are by history row. `due` and `tiles` are the screen's own, for this row. A sheet opened over it shows this same `row` and `seen`. */
class MeasureRead(
    val row: MyDataRow,
    val seen: Seen,
    val history: MetricHistory,
    val chart: ChartData?,
    val due: String?,
    val tiles: List<StatTile>,
    val guides: List<LibraryLink>,
    val removals: Map<String, Removal>,
    val movable: MoveTestAnswer.Eligible? = null,
)

class GuideRead(val page: LibraryPage, val reading: LibraryReading, val figures: Map<LibraryFigureKey, Figure>)

sealed interface HealthEvent {
    data class Stored(val store: StoreState) : HealthEvent
    data class Opened(val page: Page) : HealthEvent

    /** `of` is the drawing of the record the page was read from. */
    data class PageRead(val page: Page, val of: Health) : HealthEvent
    data object Back : HealthEvent

    /** The record was erased. Its pages go, and Delete stays for an erase that was not confirmed to be tried again. */
    data object Erased : HealthEvent

    /** Everything is deleted for certain, so nothing is left to delete. */
    data object Deleted : HealthEvent
}

/** The only place the screen changes. A page that was left before its answer came stays left, and an answer from an older record fills nothing. */
fun HealthState.on(event: HealthEvent): HealthState = when (event) {
    is HealthEvent.Stored -> when (val store = event.store) {
        StoreState.Opening -> HealthState.Loading
        StoreState.NoRecord -> HealthState.Start
        is StoreState.Closed -> HealthState.Closed(store, pages.filter { it == Page.Delete || it == Page.AboutYou && !deleting })
        is StoreState.Open -> store.record.health.let { health ->
            val same = (this as? HealthState.Shown)?.health?.erase == health.erase
            HealthState.Shown(health, if (same) pages.mapNotNull { it.on(health) } else pages.filter { it == Page.Delete })
        }
    }
    is HealthEvent.Opened -> pages { open ->
        val cannot = this is HealthState.Closed && event.page != Page.Delete && (event.page != Page.AboutYou || deleting)
        val page = event.page
        when {
            page is Page.Measure && page.read is Load.Unread ->
                if (open.lastOrNull() === page) open.dropLast(1) + page.copy(read = page.read.transition(ReadEvent.Ask(page.read.details))) else open
            cannot || open.any { it.key == page.key } -> open
            page is Page.Measure -> open.belowSheet + page
            else -> open + page
        }
    }
    is HealthEvent.PageRead -> pages { open -> open.map { if (it.key == event.page.key && (this as? HealthState.Shown)?.health === event.of) event.page else it } }
    HealthEvent.Back -> pages { it.dropLast(1) }
    HealthEvent.Erased -> pages { open -> open.filter { it == Page.Delete } }
    HealthEvent.Deleted -> pages { emptyList() }
}

val HealthState.pages: List<Page>
    get() = when (this) {
        is HealthState.Shown -> pages
        is HealthState.Closed -> pages
        HealthState.Loading, HealthState.Start -> emptyList()
    }

/** A screening opens as a sheet over the page before it, and holds what is opened from it. */
val List<Page>.belowSheet: List<Page> get() = takeWhile { it !is Page.Screening }

val HealthState.deleting: Boolean get() = pages.lastOrNull() == Page.Delete

private fun HealthState.pages(change: (List<Page>) -> List<Page>): HealthState = when (this) {
    is HealthState.Shown -> copy(pages = change(pages))
    is HealthState.Closed -> copy(pages = change(pages))
    HealthState.Loading, HealthState.Start -> this
}

/** The page over a newly drawn record: what it showed stays until it is read again. A measure whose last value went keeps the row it had, so what became of the value still shows. Null when the record no longer has the question or screening. */
private fun Page.on(health: Health): Page? = when (this) {
    is Page.Measure -> health.screen.myData.rows.find { it.id == row.id && it != row }?.let { copy(row = it) } ?: this
    is Page.AllData -> copy(row = health.screen.myData.rows.find { it.id == row.id } ?: row)
    is Page.Document -> health.screen.myData.documents?.run { scans + others }.orEmpty().find { it.id == document.id }?.let(Page::Document)
    is Page.Question -> health.screen.plan.questions?.cards.orEmpty().find { it.id == card.id }?.let { copy(card = it) }
    is Page.Screening -> health.lines.firstNotNullOfOrNull { line -> (line.content as? Content.Screening)?.takeIf { it.key == content.key } }?.let { copy(content = it) }
    is Page.Fitness, is Page.Guide, Page.AboutYou, Page.Delete -> this
}
