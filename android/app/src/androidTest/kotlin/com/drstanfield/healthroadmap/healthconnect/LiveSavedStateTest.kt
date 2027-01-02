package com.drstanfield.healthroadmap.healthconnect

import android.content.Intent
import android.os.Bundle
import android.os.Parcel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.health.bytesOf
import java.io.File
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.emptyFlow
import org.junit.Assert.*
import org.junit.Test

class LiveSavedStateTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val point = LivePoint(Instant.now(), Math.PI)
    private val reader = object : LiveReader {
        override suspend fun availability() = Availability.Available
        override suspend fun grants() = setOf(Metric.steps)
        override suspend fun revoke() = Unit
        override suspend fun read(metrics: Grants, from: Instant, until: Instant) =
            Readings(mapOf(Metric.steps to listOf(point)))
    }

    private fun containsNumber(bundle: Bundle): Boolean {
        val parcel = Parcel.obtain()
        try {
            bundle.writeToParcel(parcel, 0)
            val bytes = parcel.marshall()
            val needle = java.nio.ByteBuffer.allocate(8).order(java.nio.ByteOrder.LITTLE_ENDIAN).putDouble(point.value).array()
            return (0..bytes.size - needle.size).any { start -> needle.indices.all { bytes[start + it] == needle[it] } }
        } finally {
            parcel.recycle()
        }
    }

    @Test fun rotationKeepsTheModelButAndroidSavesNoReadingUS83AC22() {
        val mark = File.createTempFile("live", null, context.cacheDir)
        val factory = viewModelFactory {
            initializer { LiveModel(LiveAccess(mark, reader), emptyFlow(), { 0L }, { true }, Dispatchers.Unconfined, Dispatchers.Unconfined) }
        }
        val intent = Intent(context, MainActivity::class.java).putExtra(MainActivity.SAMPLE, true)
        try {
            ActivityScenario.launch<MainActivity>(intent).use { scenario ->
                lateinit var model: LiveModel
                scenario.onActivity {
                    model = ViewModelProvider(it, factory)[LiveModel::class.java]
                    model.resume()
                    assertSame(point, (model.state.value as LiveState.Showing).readings[Metric.steps].single())
                }
                scenario.recreate()
                val saved = Bundle()
                scenario.onActivity {
                    assertSame(model, ViewModelProvider(it, factory)[LiveModel::class.java])
                    assertTrue(model.state.value is LiveState.Showing)
                    instrumentation.callActivityOnSaveInstanceState(it, saved)
                }
                assertTrue(containsNumber(Bundle().apply { putDouble("control", point.value) }))
                assertFalse(containsNumber(saved))
                val text = bytesOf(saved)
                assertFalse(point.value.toString() in text)
                assertFalse(point.at.toString() in text)
            }
        } finally {
            mark.delete()
        }
    }

    @Test fun calendarChangesReadAgainOnlyWhileShowingUS83AC22() {
        val mark = File.createTempFile("live", null, context.cacheDir)
        val intent = Intent(context, MainActivity::class.java).putExtra(MainActivity.SAMPLE, true)
        try {
            ActivityScenario.launch<MainActivity>(intent).use { scenario ->
                scenario.onActivity { activity ->
                    val factory = viewModelFactory {
                        initializer { LiveModel(LiveAccess(mark, reader), emptyFlow(), { 0L }, { true }, Dispatchers.Unconfined, Dispatchers.Unconfined) }
                    }
                    val model = ViewModelProvider(activity, factory)[LiveModel::class.java]
                    assertSame(model, activity.live)
                    model.resume()
                    for (action in listOf(Intent.ACTION_DATE_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)) {
                        val before = model.state.value
                        activity.dayChanged.onReceive(activity, Intent(action))
                        assertNotSame(before, model.state.value)
                        assertTrue(model.state.value is LiveState.Showing)
                    }
                    model.leave()
                    activity.dayChanged.onReceive(activity, Intent(Intent.ACTION_DATE_CHANGED))
                    assertSame(LiveState.Away, model.state.value)
                }
            }
        } finally {
            mark.delete()
        }
    }
}
