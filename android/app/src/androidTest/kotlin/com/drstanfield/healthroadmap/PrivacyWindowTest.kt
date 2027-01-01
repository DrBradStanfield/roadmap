package com.drstanfield.healthroadmap

import android.os.Build
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.rules.ActivityScenarioRule
import com.drstanfield.healthroadmap.health.sampleIntent
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** US-83 AC24 */
class PrivacyWindowTest {
    @get:Rule val stage = ActivityScenarioRule<MainActivity>(sampleIntent)

    @Test fun leavingCoversTheWindowAndReturningUncoversIt() {
        assumeTrue(Build.VERSION.SDK_INT < 33)
        val screen = stage.scenario
        screen.moveToState(Lifecycle.State.STARTED)
        screen.onActivity {
            val cover = it.privacy.decor
            assertTrue(cover.isShown)
            assertTrue(cover.width >= it.window.decorView.width)
            assertTrue(cover.height >= it.window.decorView.height)
        }
        screen.moveToState(Lifecycle.State.RESUMED)
        screen.onActivity {
            assertFalse(it.privacy.decor.isShown)
            assertEquals(0, it.window.attributes.flags and FLAG_SECURE)
        }
    }
}
