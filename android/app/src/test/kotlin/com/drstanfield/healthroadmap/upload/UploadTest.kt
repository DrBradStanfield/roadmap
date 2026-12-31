package com.drstanfield.healthroadmap.upload

import com.drstanfield.healthroadmap.bridge.UploadView
import com.drstanfield.healthroadmap.bridge.UploadViewFiles
import com.drstanfield.healthroadmap.bridge.UploadViewSave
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
        val start = Upload.Starting
        val end = Upload.Closed
        for ((from, event, expected) in listOf(
            Triple(first, claim, claim), Triple(next, claim, next), Triple(claim, Upload.Claimed(first), claim),
            Triple(claim, next, next), Triple(claim, end, end), Triple(end, claim, end),
            Triple(start, start, start), Triple(start, first, first), Triple(start, end, end),
            Triple(first, start, first), Triple(first, next, next), Triple(first, end, end),
            Triple(end, start, end), Triple(end, next, end), Triple(end, end, end),
        )) assertSame(expected, transition(from, event))
    }

    @Test fun door() {
        val busy = Door.Busy()
        for ((from, tap, expected) in listOf(
            Triple(Door.Outside, Door.Sources, Door.Outside),
            Triple(Door.Outside, busy, busy),
            Triple(busy, Door.Busy(), busy),
            Triple(busy, Door.Consent, Door.Consent),
            Triple(Door.Consent, busy, busy),
            Triple(busy, Door.Sources, Door.Sources),
            Triple(Door.Sources, busy, busy),
            Triple(busy, Door.Failed, Door.Failed),
            Triple(Door.Failed, Door.Outside, Door.Outside),
            Triple(Door.Outside, Door.Failed, Door.Outside),
        )) assertSame(expected, transition(from, tap))
    }

    @Test fun panels() {
        val first = Panel.Calendar("a")
        val second = Panel.Calendar("b")
        var open = emptySet<Panel>()
        for ((tap, expected) in listOf(
            Panel.Files to setOf(Panel.Files),
            Panel.Sure to setOf(Panel.Files, Panel.Sure),
            Panel.Files to setOf(Panel.Sure),
            first to setOf(Panel.Sure, first),
            second to setOf(Panel.Sure, second),
            second to setOf(Panel.Sure),
            Panel.NotSaved to setOf(Panel.Sure, Panel.NotSaved),
        )) {
            open = transition(open, tap)
            assertEquals(expected, open)
        }
    }
}
