package com.drstanfield.healthroadmap.cloud

import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.dropbox
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.record.RecordFile
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** US-83 AC3 and AC6. The one door another app can knock on. No request leaves the phone: the only answer sent through is a refusal. */
class SignInReturnTest {
    private val app = instrumentation.targetContext.applicationContext as Application
    // With both clouds switched off the app has no connection of its own.
    private val signIn = (if (BuildConfig.DROPBOX_SYNC) dropbox(app) else Dropbox(RecordFile(app))).signIn
    private val steps = CopyOnWriteArrayList<String>()
    private val held = CopyOnWriteArrayList<Intent>()
    private val watch = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityCreated(activity: Activity, state: Bundle?) {
            steps += "${activity.javaClass.simpleName} opened"
        }
        override fun onActivityPostCreated(activity: Activity, state: Bundle?) {
            if (activity is SignInReturnActivity) held += activity.intent
        }
        override fun onActivityDestroyed(activity: Activity) {
            steps += "${activity.javaClass.simpleName} closed"
        }
        override fun onActivityStarted(activity: Activity) = Unit
        override fun onActivityResumed(activity: Activity) = Unit
        override fun onActivityPaused(activity: Activity) = Unit
        override fun onActivityStopped(activity: Activity) = Unit
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
    }

    @Before
    fun watchTheScreens() = app.registerActivityLifecycleCallbacks(watch)

    @After
    fun leave() {
        app.unregisterActivityLifecycleCallbacks(watch)
        runBlocking { signIn.leave() }
    }

    private suspend fun arrive(address: String, explicit: Boolean = false) {
        steps.clear()
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        app.startActivity(if (explicit) intent.setClass(app, SignInReturnActivity::class.java) else intent)
        await("SignInReturnActivity closed")
    }

    private suspend fun await(step: String) = assertNotNull("$step is not in $steps", withTimeoutOrNull(20_000) { while (step !in steps) delay(20) })

    @Test
    fun onlyThisAddressComesToTheApp() {
        fun taken(address: String) = app.packageManager.queryIntentActivities(Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE), 0)
            .map { it.activityInfo.name }.filter { it.startsWith("com.drstanfield") }
        assertEquals(listOf(SignInReturnActivity::class.java.name), taken("${DropboxWeb.REDIRECT}?code=a&state=b"))
        for (address in listOf("db-xf96vqvjotm5xhx://2/other", "db-xf96vqvjotm5xhx://2/token/more", "db-xf96vqvjotm5xhx://3/token", "db-other://2/token", "https://2/token")) {
            assertEquals(address, emptyList<String>(), taken(address))
        }
    }

    @Test
    fun aForgedReturnClosesWithoutOpeningTheApp() = runBlocking {
        arrive("${DropboxWeb.REDIRECT}?code=theirs&state=theirs")
        arrive("https://example.com/?code=theirs&state=theirs", explicit = true)
        delay(500)
        assertTrue("$steps", steps.none { it.startsWith("MainActivity") })
        assertEquals(SignInState.None, signIn.state.value)
    }

    @Test
    fun theAttemptsOwnReturnOpensTheAppAndLeavesNoAddressBehind() = runBlocking {
        val own = back(signIn.begin()!!, "error=access_denied")
        arrive(own)
        if (!BuildConfig.DROPBOX_SYNC) {
            assertEquals(SignInState.Away, signIn.state.value)
            assertTrue(steps.none { it == "MainActivity opened" })
            return@runBlocking
        }
        await("MainActivity opened")
        assertEquals(SignInState.Failed(SignInFailure.DECLINED), signIn.state.value)
        for (intent in held) assertNull(intent.data)
        fun tasks() = app.getSystemService(ActivityManager::class.java).appTasks.mapNotNull { it.taskInfo?.baseIntent }
        withTimeoutOrNull(5_000) { while (tasks().any { it.data != null }) delay(50) }
        val tasks = tasks()
        assertTrue("the app is in Recents", tasks.any { it.component?.className == MainActivity::class.java.name && it.flags and Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS == 0 })
        for (task in tasks) assertNull(task.data)
        arrive(own)
        delay(500)
        assertTrue("$steps", steps.none { it == "MainActivity opened" })
    }

    @Test
    fun theTabNamesItsBrowser() {
        val browsers = app.packageManager.queryIntentServices(Intent("android.support.customtabs.action.CustomTabsService"), 0).map { it.serviceInfo.packageName }
        val tab = signInTab(app, "https://www.dropbox.com/oauth2/authorize?state=made-up")
        if (browsers.isEmpty()) return assertNull(tab)
        assertTrue("${tab?.`package`}", tab!!.`package` in browsers)
        assertEquals("https://www.dropbox.com/oauth2/authorize?state=made-up", tab.dataString)
        assertTrue(tab.extras!!.containsKey("android.support.customtabs.extra.SESSION"))
    }
}
