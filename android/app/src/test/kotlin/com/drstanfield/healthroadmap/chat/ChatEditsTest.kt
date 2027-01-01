package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.*
import com.drstanfield.healthroadmap.record.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** US-84 */
class ChatEditsTest {
    private val seen = Seen("", 0, "", "", emptyMap())
    private val edits = EngineEdit.ChatEdits("medications", JsonArray(emptyList()), "")
    private val undo = Json.encodeToJsonElement(EngineEdit.serializer(), EngineEdit.ChatUndo(emptyList()))
    private val review = ChatEditReview(emptyList(), seen = JsonArray(emptyList()))
    private val meds = ChatEditMedications(emptyList(), undo)

    private fun shown(result: SaveResult, part: ChatEditMedications = meds) = ChatEdits.Ready().transition(
        Taken(seen, edits, ChatEditsPreview(part, review), result)
    )

    @Test fun onlyConfirmedWritesOfferUndo() {
        for (result in listOf(SaveResult.Saved, SaveResult.NotConfirmed, SaveResult.NotSaved(), SaveResult.Refused("reason", null))) {
            val state = shown(result)
            val first = state.banners.first()
            assertEquals(result == SaveResult.Saved, first is Banner.Updated)
            assertEquals(result == SaveResult.Saved, first.edit is EngineEdit.ChatUndo)
            val save = state.banners.last().edit as EngineEdit.ChatEdits
            assertEquals("review", save.part)
            assertEquals(review.seen, save.seen)
        }
        assertNull(shown(SaveResult.Saved, meds.copy(undo = null)).banners.first().edit)
        assertTrue(shown(SaveResult.Saved, meds.copy(refusal = "reason")).banners.first() is Banner.Problem)
    }

    @Test fun eachTapClaimsJustItsBanner() {
        for (index in 0..1) {
            val state = shown(SaveResult.Saved)
            val banner = state.banners[index]
            val tap = Apply(banner)
            val writing = state.transition(tap) as ChatEdits.Writing
            for (event in listOf(tap, Dismiss(banner), Apply(state.banners[1 - index]))) {
                assertSame(writing, writing.transition(event))
            }
            for (event in listOf(Dismiss(banner), Finished(writing, SaveResult.Saved))) {
                val next = if (event is Dismiss) state.transition(event) else writing.transition(event)
                assertEquals(listOf(state.banners[1 - index]), next.banners)
                assertSame(next, next.transition(tap))
            }
            val failed = writing.transition(Finished(writing, SaveResult.NotConfirmed))
            assertNull(failed.banners[index].edit)
            assertSame(failed, failed.transition(tap))
            val cleared = writing.transition(DropEdits)
            assertTrue(cleared.transition(Finished(writing, SaveResult.NotSaved())).banners.isEmpty())
        }
    }
}
