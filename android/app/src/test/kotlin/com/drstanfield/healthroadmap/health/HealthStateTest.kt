package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.FormGroup
import com.drstanfield.healthroadmap.bridge.HealthLayoutLine
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.ShelfDocument
import com.drstanfield.healthroadmap.bridge.ShelfDocuments
import com.drstanfield.healthroadmap.health.HealthEvent.Back
import com.drstanfield.healthroadmap.health.HealthEvent.Deleted
import com.drstanfield.healthroadmap.health.HealthEvent.Opened
import com.drstanfield.healthroadmap.health.HealthEvent.PageRead
import com.drstanfield.healthroadmap.health.HealthEvent.Stored
import com.drstanfield.healthroadmap.health.HealthState.Closed
import com.drstanfield.healthroadmap.health.HealthState.Loading
import com.drstanfield.healthroadmap.health.HealthState.Shown
import com.drstanfield.healthroadmap.health.HealthState.Start
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.record.StoreState
import org.junit.Assert.assertEquals
import org.junit.Test

class HealthStateTest {
    private val old = emptyHealth("weight")
    private val new = emptyHealth("weight")
    private val none = emptyHealth()
    private val erased = emptyHealth(erase = "[1,null]")
    private val home = Shown(old)
    private val weight = Page.Measure(old.screen.myData.vitals.single())
    private val unread = weight.copy(read = Load.Failed)
    private val guide = Page.Guide(LibraryLink("weight-waist", "Weight and waist"))
    private val all = Page.AllData(old.screen.myData.vitals.single())
    private val screening = Page.Screening(Content.Screening(HealthLayoutLine.Screening(id = "lung", title = "Lung", suggestions = emptyList()), FormGroup(id = "lung", title = "Lung", fields = emptyList(), notes = emptyList()), emptyList(), null))
    private val closed = StoreState.Closed(StoreState.Why.Damaged)

    private fun ready(health: Health) = Stored(StoreState.Ready(record(health)))
    private fun saving(health: Health) = Stored(StoreState.Saving(record(health)))
    private fun record(health: Health) = OpenRecord("{}", health, emptyMap())

    @Test
    fun everyStateAnswersEveryEvent() {
        val table = listOf(
            Triple(Loading, ready(old), home),
            Triple(Loading, Stored(StoreState.Opening), Loading),
            Triple(Loading, Stored(StoreState.NoRecord), Start),
            Triple(Loading, Stored(closed), Closed(closed)),
            Triple(Loading, Opened(weight), Loading),
            Triple(Loading, Back, Loading),
            Triple(Start, Stored(StoreState.Opening), Loading),
            Triple(Start, Opened(weight), Start),
            Triple(Closed(closed), Opened(weight), Closed(closed)),
            // US-83 AC30
            Triple(Closed(closed), Opened(Page.AboutYou), Closed(closed, listOf(Page.AboutYou))),
            Triple(Closed(closed, listOf(Page.AboutYou)), Back, Closed(closed)),
            Triple(Closed(closed, listOf(Page.AboutYou, Page.Delete)), Back, Closed(closed, listOf(Page.AboutYou))),
            Triple(Closed(closed), Back, Closed(closed)),
            Triple(home, Opened(weight), Shown(old, listOf(weight))),
            Triple(home, Back, home),
            Triple(home, PageRead(unread, old), home),
            Triple(Shown(old, listOf(weight)), Opened(all), Shown(old, listOf(weight, all))),
            Triple(Shown(old, listOf(weight, all)), PageRead(unread, old), Shown(old, listOf(unread, all))),
            Triple(Shown(old, listOf(screening)), Opened(guide), Shown(old, listOf(screening, guide))),
            Triple(Shown(old, listOf(screening, guide)), Opened(weight), Shown(old, listOf(weight))),
            Triple(Shown(old, listOf(weight)), Opened(weight), Shown(old, listOf(weight))),
            Triple(Shown(old, listOf(weight)), Opened(guide), Shown(old, listOf(weight, guide))),
            Triple(Shown(old, listOf(weight, guide)), PageRead(unread, old), Shown(old, listOf(unread, guide))),
            Triple(Shown(old, listOf(weight, guide)), Back, Shown(old, listOf(weight))),
            Triple(Shown(old, listOf(unread)), saving(old), Shown(old, listOf(unread))),
            Triple(Shown(old, listOf(unread, guide)), ready(new), Shown(new, listOf(unread, guide))),
            Triple(Shown(old, listOf(unread, guide)), ready(none), Shown(none, listOf(unread, guide))),
            Triple(Shown(old, listOf(Page.AboutYou)), ready(none), Shown(none, listOf(Page.AboutYou))),
            Triple(Shown(old, listOf(weight)), Stored(closed), Closed(closed)),
            Triple(Shown(old, listOf(Page.AboutYou, Page.Delete)), saving(old), Shown(old, listOf(Page.AboutYou, Page.Delete))),
            Triple(Shown(old, listOf(Page.AboutYou, Page.Delete)), ready(erased), Shown(erased, listOf(Page.Delete))),
            Triple(Shown(old, listOf(unread, guide)), ready(erased), Shown(erased)),
            Triple(Shown(old, listOf(unread, Page.AboutYou, Page.Delete)), HealthEvent.Erased, Shown(old, listOf(Page.Delete))),
            Triple(Shown(erased, listOf(Page.Delete)), Deleted, Shown(erased)),
            Triple(Shown(old, listOf(Page.AboutYou, Page.Delete)), Stored(closed), Closed(closed, listOf(Page.Delete))),
            Triple(Closed(closed), Opened(Page.Delete), Closed(closed, listOf(Page.Delete))),
            Triple(Closed(closed, listOf(Page.Delete)), Back, Closed(closed)),
            Triple(Closed(closed, listOf(Page.Delete)), ready(old), Shown(old, listOf(Page.Delete))),
            Triple(Closed(closed, listOf(Page.Delete)), Deleted, Closed(closed)),
        )
        for ((state, event, next) in table) assertEquals("$state on $event", next, state.on(event))
    }

    private fun document(id: String, title: String) = ShelfDocument(id = id, title = title, typeLabel = "Clinic Letter", content = "")
    private fun shelf(vararg documents: ShelfDocument) = old.screen.run { Health(copy(myData = myData.copy(documents = ShelfDocuments(emptyList(), documents.toList()))), emptyList()) }

    /** One read again shows its new words. One that is gone takes its page with it. */
    @Test
    fun aDocumentsPageFollowsTheRecord() {
        val (letter, scan) = document("a", "Letter") to document("b", "Scan")
        val open = Shown(shelf(letter, scan)).on(Opened(Page.Document(letter)))
        assertEquals(listOf(Page.Document(letter)), (open as Shown).pages)
        assertEquals(listOf(Page.Document(letter.copy(title = "Named"))), (open.on(ready(shelf(scan, letter.copy(title = "Named")))) as Shown).pages)
        assertEquals(emptyList<Page>(), (open.on(ready(shelf(scan))) as Shown).pages)
        assertEquals(emptyList<Page>(), (open.on(ready(old)) as Shown).pages)
    }

    @Test
    fun aLateAnswerNeverFillsAPageOverANewerRecord() {
        val newer = Shown(old, listOf(weight)).on(ready(new))
        assertEquals(newer, newer.on(PageRead(unread, old)))
        assertEquals(Shown(new, listOf(unread)), newer.on(PageRead(unread, new)))
    }
}
