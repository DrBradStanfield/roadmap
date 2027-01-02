package com.drstanfield.healthroadmap.supplements

import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.waitUntil
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.StoreStage
import com.drstanfield.healthroadmap.record.changed
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.ui.DeletePages
import com.drstanfield.healthroadmap.ui.HEALTH_LIST
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One stored supplement. */
internal data class Taken(val key: String, val name: String, val dose: Double?, val unit: String?, val status: String = "active")

/** What a person does with their supplements, over the real engine, store and file. */
abstract class SupplementPages : DeletePages() {
    private fun rows(part: String) = Json.parseToJsonElement(files.record.readText()).jsonObject[part]?.jsonArray.orEmpty().map { it.jsonObject }
    private fun JsonObject.word(key: String) = this[key]?.jsonPrimitive?.contentOrNull

    internal val stored: List<Taken>
        get() = rows("supplements").map { Taken(it.word("supplementKey").orEmpty(), it.word("supplementName").orEmpty(), it["doseValue"]?.jsonPrimitive?.doubleOrNull, it.word("doseUnit"), it.word("status").orEmpty()) }

    /** What the history says happened to one, oldest first. */
    internal fun history(key: String): List<String?> = rows("supplementHistory").filter { it.word("supplementKey") == key }.map { it.word("changeType") }

    /** The sample's person with these supplements alone. */
    internal fun taking(vararg taken: Taken): ByteArray {
        val rows = taken.map {
            JsonObject(mapOf(
                "id" to JsonPrimitive("id-${it.key}"), "supplementKey" to JsonPrimitive(it.key), "supplementName" to JsonPrimitive(it.name), "doseValue" to JsonPrimitive(it.dose), "doseUnit" to JsonPrimitive(it.unit),
                "status" to JsonPrimitive(it.status), "startedAt" to JsonPrimitive("2026-12-01T09:00:00.000Z"), "updatedAt" to JsonPrimitive("2026-12-01T09:00:00.000Z"), "lamport" to JsonPrimitive(0),
            ))
        }
        return changed(changed(StoreStage.sample, "supplements") { JsonArray(rows) }, "supplementHistory") { JsonArray(emptyList()) }.encodeToByteArray()
    }

    internal fun change(change: SupplementChange): SaveResult = runBlocking { store.save(store.opened().seen) { change.editOf(it.health) } }

    protected fun toList(what: SemanticsMatcher) {
        stage.waitUntil(20_000) { count(hasTestTag(HEALTH_LIST)) > 0 }
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(what)
    }

    protected fun tick(name: String) = hasContentDescription(name) and isToggleable()

    protected fun tapTick(name: String) {
        toList(tick(name))
        stage.onNode(tick(name)).performClick()
        rests()
    }

    /** Opens a taken supplement's page from its line on My health. */
    protected fun openEntry(words: String) {
        // The list's "Which one?" box holds the brand too.
        val line = hasText(words, substring = true) and hasClickAction() and !hasSetTextAction()
        toList(line)
        stage.onNode(line).performClick()
        rests()
        waitFor("Dose")
    }

    protected fun openSearch() {
        // With none taken the row says "Add a supplement", as the page's title does.
        val add = hasText(runBlocking { store.opened() }.health.lines.firstNotNullOf { line -> (line.content as? Content.Action)?.line?.takeIf { it.id == "addSupplement" } }.label) and hasClickAction()
        toList(add)
        stage.onNode(add).performClick()
        rests()
        stage.waitUntil(20_000) { count(hasContentDescription("Search or type a name")) > 0 }
    }

    protected fun typeDose(text: String) = type(hasContentDescription("Dose") and hasSetTextAction(), text)
    protected fun typeWords(text: String) = type(hasSetTextAction() and !hasContentDescription("Dose"), text)

    private fun type(box: SemanticsMatcher, text: String) {
        stage.onNode(box).performTextReplacement(text)
        rests()
    }

    protected fun pickUnit(words: String) {
        tap("Unit")
        val choice = hasText(words) and hasClickAction() and hasAnyAncestor(isPopup())
        stage.waitUntil(20_000) { count(choice) > 0 }
        stage.onNode(choice).performScrollTo().performClick()
        rests()
    }

    /** Save and Cancel stand above what scrolls. */
    protected fun tapBar(words: String) {
        stage.onNode(hasText(words) and hasClickAction()).performClick()
        rests()
    }

    internal val sheet: SupplementPage.Sheet get() = (held.supplements.state as Supplements.Open).page as SupplementPage.Sheet

    /** Waits until nothing is judged or saved, and My health shows the record as it is. */
    protected fun rests() {
        waitUntil("the page rests") {
            when (val now = held.supplements.state) {
                is Supplements.Idle, is Supplements.Stopping -> true
                is Supplements.Saving -> false
                is Supplements.Open -> now.page.turn.entry is Entry.Judged
            }
        }
        val now = runBlocking { store.opened().health }
        waitUntil("the list shows the record as it is") { (held.record.state.value as HealthState.Shown).health === now }
        stage.waitForIdle()
    }

    /** Behind the screen's back, as a late tap would. */
    protected fun send(event: SupplementsEvent) = onMain { held.supplements.send(event) }

}
