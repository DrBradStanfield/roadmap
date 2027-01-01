package com.drstanfield.healthroadmap

import android.content.Intent
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.viewModelScope
import androidx.test.core.app.ActivityScenario
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.health.HealthState
import com.drstanfield.healthroadmap.health.Load
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.pages
import com.drstanfield.healthroadmap.health.sampleIntent
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreState
import com.drstanfield.healthroadmap.record.opened
import com.drstanfield.healthroadmap.record.settled
import com.drstanfield.healthroadmap.record.valueOn
import java.io.File
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. The app's screens over its one store. */
class AppStoreTest {
    private val folders = instrumentation.targetContext.noBackupFilesDir

    private fun <T> ActivityScenario<MainActivity>.ask(question: (MainActivity) -> T): T {
        var answer: Result<T>? = null
        onActivity { answer = runCatching { question(it) } }
        return checkNotNull(answer).getOrThrow()
    }

    private fun launch(intent: Intent) = ActivityScenario.launch<MainActivity>(intent)

    /** US-83 AC4, AC16 */
    @Test
    fun onlyTheFirstStoreOfAnAppStartClearsLeftovers() {
        val app = instrumentation.targetContext.applicationContext as android.app.Application
        val copies = listOf(File(app.cacheDir, "exports/leftover/health-roadmap.json"),
            File(app.cacheDir, "originals/leftover/document.pdf"))
        fun write() = copies.forEach { copy ->
            checkNotNull(copy.parentFile).mkdirs()
            copy.writeText("{}")
        }
        val start = AppStores()
        try {
            write()
            val first = start.recordStore(app, false)
            assertTrue(first.reminders != null)
            copies.forEach { assertTrue(!it.exists()) }
            write()
            assertSame(first, start.recordStore(app, false))
            copies.forEach { assertTrue(it.exists()) }
        } finally {
            copies.forEach {
                it.delete()
                it.parentFile?.delete()
            }
        }
    }

    /** US-83 AC16 */
    @Test
    fun closingTheWindowKeepsTheFileForTheReceiver() {
        val copy = launch(sampleIntent).use { screen ->
            screen.ask { activity ->
                val export = activity.model.export
                export.start("health-roadmap.json")
                val file = (export.state as Export.Writing).file
                shareRecord(activity, file, "{}")
                export.ready(file)
                file
            }
        }
        try {
            assertEquals("{}", copy.readText())
        } finally {
            copy.delete()
            copy.parentFile?.delete()
        }
    }

    @Test
    fun twoScreensShareOneStoreAndBothShowASave() = launch(sampleIntent).use { first ->
        val store = first.ask { it.model.store }
        launch(sampleIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_MULTIPLE_TASK)).use { second ->
            assertSame(store, second.ask { it.model.store })
            val models = listOf(first, second).map { screen -> screen.ask { it.model } }
            assertNotSame(models.first(), models.last())
            runBlocking {
                store.save(EngineEdit.Add("waist", 91.0, "2026-09-01"), store.opened().seen)
                val health = store.opened().health
                for (model in models) withTimeout(10_000) { model.state.first { (it as? HealthState.Shown)?.health === health } }
            }
        }
    }

    @Test
    fun anOpenPageShowsASave() = launch(sampleIntent).use { screen ->
        val model = screen.ask { it.model }
        fun values(state: HealthState) = ((state.pages.singleOrNull() as? Page.Measure)?.read as? Load.Shown)?.value?.history?.rows?.map { it.value }.orEmpty()
        runBlocking<Unit> {
            val record = model.store.opened()
            withTimeout(10_000) { model.state.first { it is HealthState.Shown } }
            screen.ask { model.open(Page.Measure(record.health.screen.myData.vitals.first { it.metric == "waist" })) }
            withTimeout(10_000) { model.state.first { values(it).isNotEmpty() } }
            model.store.save(EngineEdit.Add("waist", 77.0, "2026-09-02"), record.seen)
            withTimeout(10_000) { model.state.first { state -> values(state).any { it.startsWith("77") } } }
        }
    }

    @Test
    fun theRecordIsDrawnAgainWhenTheAppComesBack() = launch(sampleIntent).use { screen ->
        val store = screen.ask { it.model.store }
        runBlocking<Unit> {
            val before = store.opened()
            screen.moveToState(Lifecycle.State.CREATED).moveToState(Lifecycle.State.RESUMED)
            val after = withTimeout(10_000) { store.state.first { it is StoreState.Ready && it.record.health !== before.health } as StoreState.Ready }
            assertEquals(before.text, after.record.text)
        }
    }

    @Test
    fun aScreenThatClosesMidSaveStillSaves() {
        val days = List(20) { "2026-08-%02d".format(it + 1) }
        lateinit var store: RecordStore
        val callers = mutableListOf<Job>()
        launch(sampleIntent).use { screen ->
            store = screen.ask { it.model.store }
            val seen = runBlocking { store.opened().seen }
            screen.ask { activity -> days.mapTo(callers) { activity.model.viewModelScope.launch { store.save(EngineEdit.Add("waist", 90.0, it), seen) } } }
        }
        assertTrue("every save was over before the screen closed", callers.last().isCancelled)
        runBlocking { withTimeout(60_000) { store.state.first { state -> state is StoreState.Ready && days.all { valueOn(state.record.text, "waist", it) != null } } } }
        val text = File(folders, "Sample/health-roadmap.json").readText()
        assertEquals(days.map { 90.0 }, days.map { valueOn(text, "waist", it) })
    }

    @Test
    fun theSampleNeverTouchesThePersonsRecord() {
        val real = launch(Intent(sampleIntent).apply { removeExtra(MainActivity.SAMPLE) }).use { it.ask { activity -> activity.model.store } }
        runBlocking { assertEquals(StoreState.NoRecord, real.settled()) }
        launch(sampleIntent).use { screen ->
            val sample = screen.ask { it.model.store }
            assertNotSame(real, sample)
            runBlocking { sample.opened() }
        }
        assertTrue(File(folders, "Sample/health-roadmap.json").exists())
        assertTrue(!File(folders, "Record/health-roadmap.json").exists())
    }
}
