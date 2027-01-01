package com.drstanfield.healthroadmap.values

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.health.assertNothingIsCut
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.health.struck
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.erases
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.Dates
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-04 AC10 and AC11, US-83 AC13. */
class MoveTestSheetTest : ValuePages("move-test") {
    @Test fun dateOpensTheSheetAndOnlyMoveWrites() = moves(clash = false)

    @Test fun theValueChosenInAClashIsTheOneKept() = moves(clash = true)

    private fun moves(clash: Boolean) {
        show(fontScale = 2f)
        val page = run.page("ldl")
        val offer = checkNotNull(page.movable)
        val from = page.history.rows.first { it.id in offer.rowIds }.day
        val day = LocalDate.parse(from)
        val to = (1..day.lengthOfMonth()).map { day.withDayOfMonth(it) }.first {
            it < LocalDate.now() && page.history.rows.none { row -> row.day == it.toString() }
        }
        if (clash) {
            run.sheet("ldl")
            run.type("%.1f".format(Locale.US, page.history.rows.first { it.day == from && it.id in offer.rowIds }.value.toDouble() * 0.9))
            run.day(to.toString())
            run.save()
            assertTrue(run.isClosed)
            run.disk.recordsWritten = 0
        }
        val plan = runBlocking { run.store.preview(run.store.opened(), from, to.toString()) } as MoveTestAnswer.Preview
        openPage(page.row.label)
        showAll()
        val date = hasContentDescription("${offer.title}, ${Dates(Locale.getDefault()).day(from)}")
        waitFor(date)
        stage.onNode(date).performClick()
        val move = hasText("Move") and hasClickAction()
        waitFor(move)
        stage.onNode(move).assertIsNotEnabled()
        stage.onNode(hasText("Day ", substring = true) and hasClickAction()).performClick()
        val target = hasText(to.format(DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", Locale.US)), substring = true)
        waitFor(target)
        stage.onNode(target).performScrollTo().performClick()
        tap("OK")
        waitFor(hasText(plan.question))
        val moving = page.history.rows.first { it.day == from && it.id in offer.rowIds }.value
        if (clash) {
            val choice = plan.clashes.single()
            stage.onNode(move).assertIsNotEnabled()
            stage.onNode(hasText(choice.moving) and hasClickAction()).performScrollTo().performClick()
        }
        stage.onNode(move).assertIsEnabled()
        stage.assertNothingIsCut()
        assertEquals(0, run.disk.recordsWritten)
        tap("Move")
        stage.waitUntil(20_000) { run.model.state is Values.Moved || run.model.state is Values.Idle }
        assertEquals(1, run.disk.recordsWritten)
        val landed = run.page("ldl").history.rows.filter { it.day == plan.to }
        assertEquals(moving, landed.single { it.status == "active" }.value)
        if (clash) assertTrue(landed.any { it.struck })
    }

    @Test fun aMoveStillSavesAfterTheUnitsChanged() {
        run.open()
        val page = run.page("ldl")
        val from = page.history.rows.first { it.id in checkNotNull(page.movable).rowIds }.day
        val to = LocalDate.parse(from).minusDays(1).toString()
        runBlocking {
            assertEquals(SaveResult.Saved, run.store.save(EngineEdit.Units(if (page.seen.units == "si") "conventional" else "si"), page.seen))
            val plan = run.store.preview(run.store.opened(), from, to) as MoveTestAnswer.Preview
            assertEquals(MoveResult.Saved, run.store.moveTest(page.seen, plan, plan.clashes.associate { it.heldId to "moving" }))
        }
    }

    @Test fun anEraseRefusesTheOldPreview() {
        run.open()
        val page = run.page("ldl")
        val from = page.history.rows.first { it.id in checkNotNull(page.movable).rowIds }.day
        val to = LocalDate.parse(from).minusDays(1).toString()
        runBlocking {
            val plan = run.store.preview(run.store.opened(), from, to) as MoveTestAnswer.Preview
            run.store.erases()
            assertTrue(run.store.opened().seen.erase != page.seen.erase)
            val before = run.text
            assertEquals(MoveResult.Changed, run.store.moveTest(page.seen, plan, plan.clashes.associate { it.heldId to "held" }))
            assertTrue(before == run.text)
        }
    }
}
