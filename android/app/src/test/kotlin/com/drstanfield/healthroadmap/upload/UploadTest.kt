package com.drstanfield.healthroadmap.upload

import com.drstanfield.healthroadmap.bridge.*
import kotlinx.serialization.json.Json
import org.junit.Assert.assertSame
import org.junit.Assert.assertEquals
import org.junit.Test

class UploadTest {
    @Test fun transitions() {
        val view = UploadView(
            summary = "", sections = emptyList(), files = UploadViewFiles("", emptyList()),
            notices = emptyList(), save = UploadViewSave("", false),
        )
        val first = Upload.Running("first", view)
        val next = Upload.Running("next", view)
        val claim = Upload.Claimed(first)
        // US-83 AC43
        assertEquals(true, Door.Outside.busy(claim))
        assertEquals(true, Door.Outside.busy(Upload.Running("", view.copy(closeEnabled = false))))
        assertEquals(false, Door.Outside.busy(next))
        val start = Upload.Starting
        val end = Upload.Closed
        val uncertain = Upload.NotConfirmed
        for ((from, event, expected) in listOf(
            Triple(first, uncertain, uncertain), Triple(uncertain, next, uncertain),
            Triple(uncertain, claim, uncertain), Triple(uncertain, end, uncertain),
            Triple(end, uncertain, end), Triple(first, claim, claim), Triple(next, claim, next), Triple(claim, Upload.Claimed(first), claim),
            Triple(claim, next, next), Triple(claim, end, end), Triple(end, claim, end),
            Triple(start, start, start), Triple(start, first, first), Triple(start, end, end),
            Triple(first, start, first), Triple(first, next, next), Triple(first, end, end),
            Triple(end, start, end), Triple(end, next, end), Triple(end, end, end),
        )) assertSame(expected, transition(from, event))
    }

    /** US-83 AC20 */
    @Test fun sharingMenu() {
        for ((from, tap) in listOf(SharingMenu.Open to SharingMenu.Closed, SharingMenu.Closed to SharingMenu.Open)) {
            assertSame(tap, from.transition(SharingMenu.Event.Tap))
            assertSame(SharingMenu.Closed, from.transition(SharingMenu.Event.Dismiss))
        }
    }

    /** US-83 AC20 */
    @Test fun door() {
        val pending = Door.Withdrawing()
        val busy = Door.Busy()
        val problem = Door.Problem("folderEmpty")
        for ((from, tap, expected) in listOf(
            Triple(Door.Outside, Door.Question, Door.Question),
            Triple(Door.Question, busy, Door.Question),
            Triple(Door.Question, pending, Door.Question),
            Triple(Door.Question, Door.Outside, Door.Outside),
            Triple(Door.Sources, Door.Question, Door.Sources),
            Triple(Door.Outside, pending, Door.Outside),
            Triple(busy, pending, pending),
            Triple(busy, Door.Outside, Door.Outside),
            Triple(Door.Sources, Door.Outside, Door.Outside),
            Triple(Door.Consent, Door.Outside, Door.Outside),
            Triple(Door.Consent, pending, pending),
            Triple(Door.Sources, pending, pending),
            Triple(pending, Door.Withdrawing(), pending),
            Triple(pending, busy, pending),
            Triple(pending, Door.Failed, pending),
            Triple(pending, Door.Sources, pending),
            Triple(pending, Door.StillSharing, Door.StillSharing),
            Triple(Door.StillSharing, pending, pending),
            Triple(pending, Door.Outside, Door.Outside),
            Triple(Door.Outside, Door.Sources, Door.Outside),
            Triple(Door.Outside, busy, busy),
            Triple(busy, Door.Busy(), busy),
            Triple(busy, Door.Consent, Door.Consent),
            Triple(Door.Consent, busy, busy),
            Triple(busy, Door.Sources, Door.Sources),
            Triple(Door.Sources, busy, busy),
            Triple(busy, Door.Changed, Door.Changed),
            Triple(Door.Sources, Door.Changed, Door.Changed),
            Triple(Door.Consent, Door.Changed, Door.Changed),
            Triple(Door.Outside, Door.Changed, Door.Outside),
            Triple(Door.Changed, busy, Door.Changed),
            Triple(Door.Changed, Door.Outside, Door.Outside),
            Triple(busy, Door.Failed, Door.Failed),
            Triple(busy, problem, problem),
            Triple(problem, busy, problem),
            Triple(problem, Door.Outside, Door.Outside),
            Triple(Door.Outside, problem, Door.Outside),
            Triple(Door.Failed, Door.Outside, Door.Outside),
            Triple(Door.Outside, Door.Failed, Door.Outside),
        )) assertSame(expected, transition(from, tap))
    }

    @Test fun panels() {
        val first = Panel.Calendar("a")
        val second = Panel.Calendar("b")
        val doc = Panel.Document("b")
        val date = Panel.Calendar("date:b")
        var open = emptySet<Panel>()
        for ((tap, expected) in listOf(
            Panel.Files to setOf(Panel.Files),
            Panel.Sure to setOf(Panel.Files, Panel.Sure),
            Panel.Files to setOf(Panel.Sure),
            first to setOf(Panel.Sure, first),
            second to setOf(Panel.Sure, second),
            second to setOf(Panel.Sure),
            doc to setOf(Panel.Sure, doc),
            second to setOf(Panel.Sure, doc, second),
            date to setOf(Panel.Sure, doc, date),
            date to setOf(Panel.Sure, doc),
            doc to setOf(Panel.Sure),
            Panel.NotSaved to setOf(Panel.Sure, Panel.NotSaved),
        )) {
            open = transition(open, tap)
            assertEquals(expected, open)
        }
    }

    @Test fun readyRowsOnTheSaveDoor() {
        val page = UploadView(
            summary = "", sections = emptyList(), files = UploadViewFiles("", emptyList()),
            notices = emptyList(), save = UploadViewSave("", true), reviewed = emptyList(),
        )
        val fit = UploadViewFit("fit", "first", ready = true)
        val letter = UploadViewFit("letter", "second", ready = true)
        val waiting = UploadViewFit("waiting", "third", ready = false)
        val fits = listOf(waiting, fit)
        val letters = listOf(letter, waiting)
        for ((view, lists) in listOf(
            page to "",
            page.copy(fits = fits) to ""","reviewedFits":["fit"]""",
            page.copy(letters = letters) to ""","reviewedLetters":["letter"]""",
            page.copy(fits = fits, letters = letters) to ""","reviewedFits":["fit"],"reviewedLetters":["letter"]""",
            page.copy(fits = listOf(waiting), letters = listOf(waiting)) to ""","reviewedFits":[],"reviewedLetters":[]""",
        )) {
            assertEquals(Json.parseToJsonElement("""{"type":"saveStarted","reviewed":[]$lists}"""), view.saveEvent())
        }
    }
}
