package com.drstanfield.healthroadmap.record

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.record.RecordResult.Absent
import com.drstanfield.healthroadmap.record.RecordResult.Record
import com.drstanfield.healthroadmap.record.RecordResult.Saved
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val NO_STOP = 1_000

/** A killed process, not a power cut: the kernel still holds whatever the save had not synced. */
class StoppedSaveTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val place = StoppedSave(context)

    @Test
    fun aStoppedReplaceLeavesTheWholeOldOrNewRecord() = stopAtEveryStep(first = false, large = false)

    @Test
    fun aStoppedReplaceOfALargeRecordLeavesTheWholeOldOrNewRecord() = stopAtEveryStep(first = false, large = true)

    @Test
    fun aStoppedFirstSaveLeavesNoRecordOrAWholeOne() = stopAtEveryStep(first = true, large = false)

    @Test
    fun aStoppedLargeFirstSaveLeavesNoRecordOrAWholeOne() = stopAtEveryStep(first = true, large = true)

    @Test
    fun aSaveWaitsForAnotherProcess() {
        place.reset()
        assertTrue(place.folder.mkdir())
        val held = PhoneDisk.lock(File(place.folder, ".lock"))
        val gone = startSave(NO_STOP, first = true, large = false)
        assertFalse(gone.await(2, TimeUnit.SECONDS))
        assertEquals(Absent, RecordFile(place.folder).read())
        held.close()
        assertTrue(gone.await(30, TimeUnit.SECONDS))
        assertTrue(place.finished.exists())
    }

    private fun stopAtEveryStep(first: Boolean, large: Boolean) {
        val old = if (first) null else StoppedSave.record("old", large)
        val new = StoppedSave.record("new", large)
        if (large) assertTrue(new.length > 3_000_000)
        val landed = mutableListOf<Boolean>()
        var strays = 0
        do {
            place.reset()
            if (old != null) assertEquals(Saved, RecordFile(place.folder).create(old))
            assertTrue("no death", startSave(landed.size, first, large).await(30, TimeUnit.SECONDS))

            val file = RecordFile(place.folder)
            val text = when (val found = file.read()) {
                is Record -> found.text
                else -> null.also { assertEquals(Absent, found) }
            }
            assertTrue("step ${landed.size} left ${text?.length} characters", text == old || text == new)
            landed += text == new
            strays += place.folder.list().orEmpty().count { it.endsWith(".tmp") }
            file.cleanUp()
            assertEquals(emptyList<String>(), place.folder.list().orEmpty().filter { it.endsWith(".tmp") })
            assertTrue(text == (file.read() as? Record)?.text)
        } while (!place.finished.exists())

        assertEquals("the old record came back", landed.sorted(), landed)
        assertTrue("$landed", landed.count { it } >= 4 && landed.count { !it } >= 7)
        assertTrue("no stop left a part-written file", strays >= 4)
    }

    private fun startSave(stopBefore: Int, first: Boolean, large: Boolean) = context.startStopped(stopBefore, if (first) 1 else 0, if (large) 1 else 0)
}

/** Answers a latch that opens when the other process has died. */
internal fun Context.startStopped(stopBefore: Int, work: Int, large: Int = 0): CountDownLatch {
    val gone = CountDownLatch(1)
    val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName, binder: IBinder) = Messenger(binder).send(Message.obtain(null, stopBefore, work, large))

        // Unbinding here stops Android starting the service again.
        override fun onServiceDisconnected(name: ComponentName) {
            unbindService(this)
            gone.countDown()
        }
    }
    assertTrue(bindService(Intent(this, StoppedSaveService::class.java), connection, Context.BIND_AUTO_CREATE))
    return gone
}
