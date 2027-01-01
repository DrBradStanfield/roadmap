package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.LatestValue
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.Line
import com.drstanfield.healthroadmap.health.Part
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.health.Reading
import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.onboarding.Tour.Bringing
import com.drstanfield.healthroadmap.onboarding.Tour.Done
import com.drstanfield.healthroadmap.onboarding.Tour.New
import com.drstanfield.healthroadmap.onboarding.Tour.Returning
import com.drstanfield.healthroadmap.onboarding.Tour.Showing
import com.drstanfield.healthroadmap.onboarding.Tour.Waiting
import com.drstanfield.healthroadmap.onboarding.TourEvent.AtList
import org.junit.Assert.assertEquals
import org.junit.Test

/** US-83 AC5 */
class TourTest {
    private val plan = QuestionWords.read(checkNotNull(javaClass.getResource("/shared-constants.json")).readText()).tour

    @Test
    fun theListOnlyAnswersForTheTipItShowed() {
        val first = Place(0, 0)
        val waiting = Waiting(first)
        val moving = Bringing(first)
        val up = Showing(first)
        val second = Waiting(Place(1, 0))
        val last = Showing(Place(2, 0))
        val table = listOf(
            Triple(New, TourEvent.Started, waiting),
            Triple(waiting, AtList(waiting, TipAction.OffScreen, plan), moving),
            Triple(moving, AtList(moving, TipAction.Visible, plan), up),
            Triple(moving, AtList(moving, TipAction.Close, plan), moving),
            Triple(up, AtList(up, TipAction.Close, plan), second),
            Triple(second, AtList(up, TipAction.Close, plan), second),
            Triple(second, AtList(second, TipAction.Missing, plan), Waiting(last.place)),
            Triple(up, AtList(up, TipAction.Skip, plan), Returning),
            Triple(last, AtList(last, TipAction.Skip, plan), last),
            Triple(last, AtList(last, TipAction.Close, plan), Returning),
            Triple(Returning, AtList(Returning, TipAction.Top, plan), Done),
            Triple(Done, TourEvent.Started, Done),
            Triple(Done, TourEvent.Erased, New),
            Triple(New, AtList(up, TipAction.Close, plan), New),
            Triple(New, TourEvent.Read(""), New),
            Triple(New, TourEvent.Read(second.mark), second),
            Triple(New, TourEvent.Read(last.mark), Waiting(last.place)),
            Triple(New, TourEvent.Read(Returning.mark), Done),
        )
        for ((from, event, to) in table) assertEquals("$from $event", to, transition(from, event))
    }

    @Test
    fun savesSurviveLaunchAndEndTheTourBeforeAnotherTip() {
        var state: Tour = transition(New, TourEvent.Started)
        repeat(3) { count ->
            val saved = transition(state, TourEvent.Saved)
            val resumed = transition(New, TourEvent.Read(saved.mark))
            state = transition(resumed, AtList(resumed, TipAction.Visible, plan))
            assertEquals(if (count == 2) Done else Showing(Place(0, count + 1)), state)
        }
    }

    @Test
    fun theFirstDrawnRowYieldsToOneWithAReading() {
        val screen = emptyHealth("waist", "weight").screen
        val rows = screen.myData.vitals
        fun row(index: Int, latest: LatestValue? = null): Line {
            val item = rows[index].copy(latest = latest)
            return Line(Content.Value(item.metric, Reading.of(item), item), null, Part.WHOLE)
        }
        val tip = plan.tips.first()
        assertEquals(-1, tip.anchor(emptyHealth()))
        assertEquals(0, tip.anchor(Health(screen, listOf(row(0), row(1)))))
        assertEquals(1, tip.anchor(Health(screen, listOf(row(0), row(1, LatestValue("", "", ""))))))
    }
}
