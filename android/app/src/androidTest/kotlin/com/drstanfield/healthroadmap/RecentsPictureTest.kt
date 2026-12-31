package com.drstanfield.healthroadmap

import android.content.Intent
import android.graphics.Bitmap
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.view.WindowManager
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC11, on Android 13 or later, with the sample record. */
class RecentsPictureTest {
    private val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun shell(command: String) =
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command)).use { it.readBytes() }

    /** The colours in the middle of the screen, in coarse steps. A blank picture is one or two. */
    private fun colours(): Int {
        val shot = requireNotNull(automation.takeScreenshot()) { "a screenshot works" }.copy(Bitmap.Config.ARGB_8888, false)
        val seen = mutableSetOf<Int>()
        for (x in shot.width * 3 / 10 until shot.width * 7 / 10 step 3) for (y in shot.height * 3 / 10 until shot.height * 6 / 10 step 3) seen += shot.getPixel(x, y) and 0xF0F0F0
        return seen.size
    }

    private fun wait(what: String, done: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 30_000
        while (!done()) { assertTrue(what, SystemClock.uptimeMillis() < end); SystemClock.sleep(500) }
    }

    @Test
    fun recentAppsHasNoPictureAndAScreenshotStillWorks() {
        ActivityScenario.launch<MainActivity>(Intent(context, MainActivity::class.java).putExtra(MainActivity.SAMPLE, true)).use { scenario ->
            wait("a screenshot of My health shows it") { colours() > 8 }
            scenario.onActivity { assertEquals(0, it.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) }
            shell("input keyevent KEYCODE_HOME")
            SystemClock.sleep(3_000)
            shell("input keyevent KEYCODE_APP_SWITCH")
            SystemClock.sleep(4_000)
            val seen = colours()
            shell("input keyevent KEYCODE_HOME")
            assertTrue("the list shows no picture of the app: $seen colours", seen < 4)
        }
    }
}
