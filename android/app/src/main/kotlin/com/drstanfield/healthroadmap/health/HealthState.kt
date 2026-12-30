package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryPage
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.bridge.StatTile

sealed interface HealthState {
    data object Loading : HealthState
    data object Failed : HealthState

    /** `pages` lie over My health, the one on screen last. */
    data class Shown(val health: Health, val pages: List<Page> = emptyList()) : HealthState
}

/** What a page waits for from the engine. */
sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data object Failed : Load<Nothing>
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

    data class Question(val card: QuestionCard, val guide: LibraryLink? = null) : Page {
        override val key get() = "question.${card.id}"
    }

    data class Guide(val link: LibraryLink, val read: Load<GuideRead> = Load.Loading) : Page {
        override val key get() = "guide.${link.id}"
    }
}

/** A measure's page. `due` and `tiles` are the screen's own, for this row. */
class MeasureRead(
    val history: MetricHistory,
    val chart: ChartData?,
    val due: String?,
    val tiles: List<StatTile>,
    val guides: List<LibraryLink>,
)

class GuideRead(val page: LibraryPage, val reading: LibraryReading)

sealed interface HealthEvent {
    data class Drawn(val health: Health) : HealthEvent
    data object NotDrawn : HealthEvent
    data class Opened(val page: Page) : HealthEvent
    data class PageRead(val page: Page) : HealthEvent
    data object Back : HealthEvent
}

/** The only place the screen changes. A page that was left before its answer came stays left. */
fun HealthState.on(event: HealthEvent): HealthState = when (event) {
    is HealthEvent.Drawn -> HealthState.Shown(event.health)
    HealthEvent.NotDrawn -> HealthState.Failed
    is HealthEvent.Opened -> pages { open -> if (open.any { it.key == event.page.key }) open else open + event.page }
    is HealthEvent.PageRead -> pages { open -> open.map { if (it.key == event.page.key) event.page else it } }
    HealthEvent.Back -> pages { it.dropLast(1) }
}

private fun HealthState.pages(change: (List<Page>) -> List<Page>): HealthState =
    if (this is HealthState.Shown) copy(pages = change(pages)) else this
