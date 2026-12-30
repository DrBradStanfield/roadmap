package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.health.HealthEvent.Back
import com.drstanfield.healthroadmap.health.HealthEvent.Drawn
import com.drstanfield.healthroadmap.health.HealthEvent.NotDrawn
import com.drstanfield.healthroadmap.health.HealthEvent.Opened
import com.drstanfield.healthroadmap.health.HealthEvent.PageRead
import com.drstanfield.healthroadmap.health.HealthState.Failed
import com.drstanfield.healthroadmap.health.HealthState.Loading
import com.drstanfield.healthroadmap.health.HealthState.Shown
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class HealthStateTest {
    private val empty = Health(Json.decodeFromString<ScreenAnswer>(EMPTY), emptyList())
    private val home = Shown(empty)
    private val weight = Page.Measure(MyDataRow("weight", "Weight", "kg"))
    private val unread = weight.copy(read = Load.Failed)
    private val guide = Page.Guide(LibraryLink("weight-waist", "Weight and waist"))

    @Test
    fun everyStateAnswersEveryEvent() {
        val table = listOf(
            Triple(Loading, Drawn(empty), home),
            Triple(Loading, NotDrawn, Failed),
            Triple(Loading, Opened(weight), Loading),
            Triple(Loading, Back, Loading),
            Triple(Failed, Opened(weight), Failed),
            Triple(Failed, Back, Failed),
            Triple(home, Opened(weight), Shown(empty, listOf(weight))),
            Triple(home, Back, home),
            Triple(home, PageRead(unread), home),
            Triple(Shown(empty, listOf(weight)), Opened(weight), Shown(empty, listOf(weight))),
            Triple(Shown(empty, listOf(weight)), Opened(guide), Shown(empty, listOf(weight, guide))),
            Triple(Shown(empty, listOf(weight, guide)), PageRead(unread), Shown(empty, listOf(unread, guide))),
            Triple(Shown(empty, listOf(weight, guide)), Back, Shown(empty, listOf(weight))),
        )
        for ((state, event, next) in table) assertEquals("$state on $event", next, state.on(event))
    }

    private companion object {
        const val EMPTY = """{"plan":{},"myData":{"unitSystem":"si","profile":{"heightUnit":"cm"},"vitals":[],"bloodTests":[],
            "psa":{"metric":"psa","label":"PSA","unit":"ng/mL"},"medications":[],"screenings":[],"months":{"past":[],"future":[]},
            "supplements":{"active":[],"stopped":[],"choices":[],"units":[]}}}"""
    }
}
