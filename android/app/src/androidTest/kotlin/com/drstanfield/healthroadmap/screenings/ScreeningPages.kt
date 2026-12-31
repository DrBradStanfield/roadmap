package com.drstanfield.healthroadmap.screenings

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.FormField
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.pages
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
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals

/** One stored test. */
internal data class TestRow(val id: String?, val screening: String, val method: String, val date: String, val result: String?, val status: String, val corrects: String?) {
    val said get() = listOf(method, date, result)
}

/** What a person does on a screening's page, over the real engine, store and file. */
abstract class ScreeningPages : DeletePages() {
    internal val rows: List<TestRow>
        get() = Json.parseToJsonElement(files.record.readText()).jsonObject["screeningHistory"]?.jsonArray.orEmpty().map { it.jsonObject }.map { row ->
            fun word(key: String) = row[key]?.jsonPrimitive?.contentOrNull
            TestRow(word("id"), word("screening").orEmpty(), word("method").orEmpty(), word("date").orEmpty(), word("result"), word("status").orEmpty(), word("correctsId"))
        }

    internal fun active(screening: String = "colorectal") = rows.filter { it.screening == screening && it.status == "active" }

    /** Null also when it was cleared. */
    protected fun answer(name: String): String? = Json.parseToJsonElement(files.record.readText()).jsonObject.getValue("screenings").jsonObject[name]?.jsonPrimitive?.contentOrNull?.ifEmpty { null }

    /** The sample's person with these answers alone, and no test. */
    protected fun person(sex: String = "male", born: Int = 1961, vararg answers: Pair<String, String>): ByteArray {
        var record = changed(StoreStage.sample, "profile") { JsonObject(it.jsonObject + mapOf("sex" to JsonPrimitive(sex), "birthYear" to JsonPrimitive(born))) }
        record = changed(record, "screenings") { old -> JsonObject(old.jsonObject.filterKeys { it == "updatedAt" || it == "lamport" } + answers.associate { it.first to JsonPrimitive(it.second) }) }
        return changed(record, "screeningHistory") { JsonArray(emptyList()) }.encodeToByteArray()
    }

    protected fun save(vararg edits: EngineEdit) = runBlocking { for (edit in edits) assertEquals("$edit", SaveResult.Saved, store.save(edit, store.opened().seen)) }

    /** As this window draws it. */
    internal fun content(screening: String): Content.Screening = drawn().lines.firstNotNullOf { line -> (line.content as? Content.Screening)?.takeIf { it.line.id == screening } }

    private fun drawn(): Health = runBlocking { store.opened().health }

    internal fun field(screening: String, key: String): FormField? = content(screening).group.fields.find { it.key == key }

    protected fun openScreening(screening: String) {
        stage.waitUntil(20_000) { count(hasTestTag(HEALTH_LIST)) > 0 }
        val title = hasText(content(screening).line.title) and hasClickAction()
        stage.onNodeWithTag(HEALTH_LIST).performScrollToNode(title)
        stage.onNode(title).performClick()
        waitUntil("the page is read") { (held.record.state.value.pages.lastOrNull() as? Page.Screening)?.seen != null }
        stage.waitForIdle()
    }

    /** Opens the menu of a question or a box, and picks from it. */
    protected fun pick(name: String, words: String) {
        tap(name)
        pickOpen(words)
    }

    protected fun pickOpen(words: String) {
        val choice = hasText(words) and hasClickAction() and hasAnyAncestor(isPopup())
        stage.waitUntil("$words is offered", 20_000) { count(choice) > 0 }
        stage.onNode(choice).performScrollTo().performClick()
        rests()
    }

    /** Waits until nothing is judged or saved. */
    protected fun rests() {
        waitUntil("the page rests") {
            when (val now = held.screenings.state) {
                is Screenings.Idle, is Screenings.Removing -> true
                is Screenings.Saving -> false
                is Screenings.Asking -> now.question.turn.entry !is Entry.Waiting && !now.question.turn.busy
                is Screenings.Testing -> !now.entry.busy
            }
        }
        val now = drawn()
        waitUntil("the page shows the record as it is") { (held.record.state.value as HealthState.Shown).run { health === now && pages.all { it !is Page.Screening || it.seen != null } } }
        stage.waitForIdle()
    }

    /** From "Add a test" to Save. A screening with one method does not ask which. */
    protected fun addTest(method: String?, year: String, month: String, result: String) {
        tap("Add a test")
        method?.let { waitFor(it); tap(it) }
        waitFor("When was the test?")
        pick("Year", year)
        pick("Month", month)
        tap("Next")
        waitFor("Result")
        tap(result)
        saveTest()
    }

    /** Save and Cancel stand above what scrolls. */
    protected fun tapBar(words: String) = stage.onNode(hasText(words) and hasClickAction()).performClick()

    protected fun saveTest() {
        tapBar("Save")
        rests()
    }

    /** Behind the screen's back, as a late tap or another control would. */
    protected fun send(event: ScreeningsEvent) = onMain { held.screenings.send(event) }
}
