package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.MoveTestClash
import com.drstanfield.healthroadmap.health.emptyHealth
import com.drstanfield.healthroadmap.record.OpenRecord
import java.security.MessageDigest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-04 AC8 and AC11. */
class MoveTestFlowTest {
    private fun JsonObject.word(key: String) = getValue(key).jsonPrimitive.content
    private val JsonObject.opened get() = getValue("opened").jsonPrimitive.int

    private fun JsonObject.result() = when (word("status")) {
        "ok" -> MoveResult.Saved
        "changed" -> MoveResult.Changed
        "error" -> MoveResult.Error
        "invalid" -> getValue("refusal").jsonObject.run { MoveResult.Invalid(word("reason"), word("message")) }
        else -> error("Unknown result")
    }

    private fun JsonObject.flow(): MoveFlow = when (word("phase")) {
        "unasked" -> MoveFlow.Unasked
        "closed" -> MoveFlow.Closed(opened)
        "open", "saving" -> {
            val panel = Panel(word("from"), word("to"), getValue("answers").jsonObject.mapValues { it.value.jsonPrimitive.content })
            if (word("phase") == "saving") MoveFlow.Saving(opened, panel)
            else MoveFlow.Open(opened, panel, getValue("failure").takeUnless { it == JsonNull }?.jsonObject?.result() as MoveResult.Failure?)
        }
        else -> error("Unknown phase")
    }

    private fun JsonObject.event() = when (word("type")) {
        "pick" -> MoveEvent.Pick(word("from"), word("to"))
        "answer" -> MoveEvent.Answer(word("heldId"), word("keep"))
        "press" -> MoveEvent.Press
        "close" -> MoveEvent.Close
        "landed" -> MoveEvent.Landed(opened, getValue("outcome").jsonObject.result())
        else -> error("Unknown event")
    }

    @Test fun sharedTable() {
        val bytes = checkNotNull(javaClass.getResource("/move-test-flow-cases.json")).readBytes()
        val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        assertEquals("d2f8f64590d65f9a00bd4afd061b7263e72f1f0df62b75031d419f3f048f321f", hash)
        val cases = Json.parseToJsonElement(bytes.decodeToString()).jsonObject.getValue("cases").jsonArray
        assertEquals(30, cases.size)
        for (case in cases) with(case.jsonObject) {
            assertEquals(word("name"), getValue("next").jsonObject.flow(), transition(getValue("state").jsonObject.flow(), getValue("event").jsonObject.event()))
        }
    }

    @Test fun theSheetOnlyActsOnThePreviewItShows() {
        val record = OpenRecord("{}", emptyHealth(), emptyMap())
        val source = MoveSource("row", "from", "title", record.seen, "changed")
        val start = transition(Values.Idle(), ValuesEvent.MoveTapped(source)).first as Values.Moving
        fun Values.Moving.step(event: MoveAction) = on(event).first as Values.Moving
        val picking = start.step(MoveAction.Calendar)
        val first = picking.step(MoveAction.Pick("first", 1))
        val next = first.step(MoveAction.Calendar).step(MoveAction.Pick("next", 2))
        val clash = MoveTestClash("id", "heading", "held", "moving")
        val plan = MoveTestAnswer.Preview("from", "next", "question", emptyList(), clashes = listOf(clash), success = "done")
        val ready = next.step(MoveAction.Preview(next.view as MoveView.Reading, plan))
        val answered = ready.step(MoveAction.Choose("id", "held"))
        val saving = answered.step(MoveAction.Press)
        val retry = saving.step(MoveAction.Finished(start.revision, MoveResult.Error))
        val refreshed = retry.step(MoveAction.Preview(retry.view as MoveView.Reading, plan.copy(clashes = listOf(clash.copy(held = "new")))))
        assertEquals(start, picking.step(MoveAction.Back))
        assertEquals(next, next.step(MoveAction.Preview(first.view as MoveView.Reading, plan)))
        assertEquals(2L, (ready.view as MoveView.Ready).due)
        assertTrue(ready.step(MoveAction.Said(ready.view as MoveView.Ready)).view is MoveView.Said)
        for (sheet in listOf(start, picking, next, ready, saving, retry, refreshed)) {
            assertFalse(sheet.canMove)
            assertEquals(sheet to null, sheet.on(MoveAction.Press))
            assertTrue(transition(sheet, ValuesEvent.Erased).first is Values.Idle)
        }
        assertTrue(answered.canMove)
        assertTrue(answered.on(MoveAction.Press).second is ValuesEffect.Move)
        assertEquals(saving to null, saving.on(ValuesEvent.Closed))
        assertEquals(saving, saving.step(MoveAction.Finished(0, MoveResult.Saved)))
        assertTrue(retry.step(MoveAction.Preview(retry.view as MoveView.Reading, plan)).canMove)
        val done = Values.Moved("done", "row", "next", start.revision)
        assertEquals(done, saving.on(MoveAction.Finished(start.revision, MoveResult.Saved)).first)
        assertEquals(Values.Idle(revision = start.revision), transition(done, ValuesEvent.WordsRead).first)
        val unavailable = next.step(MoveAction.Preview(next.view as MoveView.Reading, null))
        assertEquals(MoveView.Unavailable, unavailable.view)
        assertTrue(unavailable.step(MoveAction.Pick("next", 3)).view is MoveView.Reading)
        assertTrue(answered.step(MoveAction.Refresh(record)).view is MoveView.Reading)
        val switched = OpenRecord("{}", emptyHealth(), emptyMap(), 1L)
        assertEquals(Values.Idle("changed", "row", start.revision), answered.on(MoveAction.Refresh(switched)).first)
    }
}
