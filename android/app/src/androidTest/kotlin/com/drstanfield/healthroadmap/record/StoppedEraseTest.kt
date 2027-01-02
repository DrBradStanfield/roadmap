package com.drstanfield.healthroadmap.record

import android.content.Context
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.onboarding.FirstRun
import com.drstanfield.healthroadmap.onboarding.FirstRunModel
import com.drstanfield.healthroadmap.onboarding.onMain
import com.drstanfield.healthroadmap.onboarding.rests
import com.drstanfield.healthroadmap.reminders.Delivery
import com.drstanfield.healthroadmap.reminders.Permission
import com.drstanfield.healthroadmap.reminders.ReminderMode
import com.drstanfield.healthroadmap.reminders.Reminders
import com.drstanfield.healthroadmap.reminders.Schedule
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.time.LocalDate
import java.time.ZonedDateTime
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC8 and AC9. The app's process killed before each step of an erase, then opened again. A killed process, not a power cut. */
class StoppedEraseTest {
    private val context: Context = instrumentation.targetContext
    private val place = StoppedSave(context)

    @After
    fun leave() {
        place.reset()
    }

    @Test
    fun aStoppedEraseLeavesTheWholeRecordOrAnEmptyOneThatAsksItsQuestions() = stopAtEveryStep(StoreStage.sample.encodeToByteArray())

    @Test
    fun aStoppedRemovalOfADamagedFileLeavesItsBytesOrANewRecord() = stopAtEveryStep(StoreStage.sample.encodeToByteArray().copyOf(900))

    private fun seed(old: ByteArray): File {
        val hash = MessageDigest.getInstance("SHA-256").digest(old).joinToString("") { "%02x".format(it) }
        val due = LocalDate.now().minusDays(1).atStartOfDay()
        return File(place.folder, "reminders").apply {
            writeText(Json.encodeToString(Schedule(0, hash, listOf(due.toString()), null)))
        }
    }

    @Test fun aFailedClearIsReportedBeforeReplacement() = runBlocking {
        place.reset()
        assertTrue(place.folder.mkdir())
        val old = StoreStage.sample.encodeToByteArray()
        val record = File(place.folder, "health-roadmap.json").apply { writeBytes(old) }
        val reminders = seed(old)
        val disk = object : Disk by PhoneDisk {
            override fun remove(file: File) {
                if (file == reminders) throw IOException("clear")
                PhoneDisk.remove(file)
            }
        }
        val store = RecordStore(RecordFile(place.folder, disk)) { StoreStage.engine }
        store.settled()
        assertEquals(Erase.Finished(EraseOutcome.NotSaved), store.erases())
        assertArrayEquals(old, record.readBytes())
        assertTrue(reminders.exists())
    }

    private class Notices : Delivery {
        var posts = 0
        override fun permission() = Permission.Allowed
        override fun cancel() = Unit
        override fun replace(next: ZonedDateTime?) = Unit
        override fun post() { posts++ }
    }

    private fun stopAtEveryStep(old: ByteArray) {
        val readable = old.size > 900
        val record = File(place.folder, "health-roadmap.json")
        val chat = File(place.folder, "chat-history.json")
        val initial = """{"conversations":[{"id":"thread","title":"question","messages":[]}]}"""
        val landed = mutableListOf<Boolean>()
        val cleared = mutableListOf<Boolean>()
        do {
            place.reset()
            assertTrue(place.folder.mkdir())
            record.writeBytes(old)
            place.seedInbox()
            val schedule = seed(old)
            chat.writeText(initial)
            File(place.folder, "unit-choices.json").writeText("""{"weight":"conventional"}""")
            assertTrue("no death", context.startStopped(landed.size, StoppedSave.ERASE).await(60, TimeUnit.SECONDS))

            val at = "step ${landed.size}"
            val bytes = record.readBytes()
            landed += !bytes.contentEquals(old)
            cleared += !schedule.exists()
            if (landed.last()) assertTrue(at, cleared.last())
            val notices = Notices()
            val reminders = Reminders(notices)
            val store = RecordStore(RecordFile(place.folder), reminders) { StoreStage.engine }
            val opened = runBlocking {
                store.remind(restore = true)
                store.settled()
            }
            if (cleared.last()) assertEquals(at, ReminderMode.Off, reminders.view.value.mode)
            assertEquals(at, if (readable && !cleared.last()) 1 else 0, notices.posts)
            if (landed.last()) {
                place.assertInboxGone()
                assertTrue(at, !chat.readText().contains("question") && chat.readText().contains("\"deleted\":true"))
                assertTrue(at, OnFile(bytes.decodeToString()).isEmpty)
                val first = onMain { FirstRunModel(store) }.also { it.rests() }.state as FirstRun.Asking
                assertEquals(at, listOf(null, null, "", ""), first.question.draft.run { listOf(sex, birth.year, height.box.run { text + feet + inches }, weight.box.text) })
                assertEquals("$at: no test keeps its own units", emptyMap<String, String>(), (opened as StoreState.Ready).record.choices)
            } else if (readable) {
                assertEquals("$at: a whole record is not asked about", FirstRun.Done, onMain { FirstRunModel(store) }.also { it.rests() }.state)
            } else {
                assertTrue(at, opened is StoreState.Closed)
            }
            if (!landed.last()) assertEquals(at, initial, chat.readText())
            assertArrayEquals("$at: opening it changes nothing", bytes, record.readBytes())
        } while (!place.finished.exists())

        assertEquals(cleared.sorted(), cleared)
        assertTrue("clear precedes replacement", cleared.indexOf(true) in 1 until landed.indexOf(true))
        assertEquals("the old record came back", landed.sorted(), landed)
        assertTrue("$landed", landed.count { it } >= 4 && landed.count { !it } >= 25)
    }
}
