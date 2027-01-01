package com.drstanfield.healthroadmap

import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.view.inspector.WindowInspector
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.rules.ActivityScenarioRule
import androidx.test.filters.SdkSuppress
import com.drstanfield.healthroadmap.health.sampleIntent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** US-83 AC24 */
class RecentsTest {
    @get:Rule val stage = ActivityScenarioRule<MainActivity>(sampleIntent)

    @Test fun screenshotsStayAvailable() {
        stage.scenario.onActivity { assertEquals(0, it.window.attributes.flags and FLAG_SECURE) }
    }

    @SdkSuppress(minSdkVersion = 29, maxSdkVersion = 32)
    @Test fun pausingDoesNotAddAWindow() {
        val screen = stage.scenario
        var windows = 0
        screen.onActivity { windows = WindowInspector.getGlobalWindowViews().size }
        screen.moveToState(Lifecycle.State.STARTED)
        screen.onActivity { assertEquals(windows, WindowInspector.getGlobalWindowViews().size) }
    }
}
