package com.drstanfield.healthroadmap

import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.ComponentInfo
import android.content.pm.PackageManager
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.cloud.SignInReturnActivity
import com.drstanfield.healthroadmap.reminders.ReminderReceiver
import org.junit.Assert.assertEquals
import org.junit.Test

class AppShapeTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val app = context.packageManager.getPackageInfo(
        context.packageName,
        PackageManager.GET_ACTIVITIES or PackageManager.GET_SERVICES or PackageManager.GET_RECEIVERS or
            PackageManager.GET_PROVIDERS or PackageManager.GET_PERMISSIONS,
    )

    @Test
    fun onlyTheLauncherAndTheSignInsReturnAreExported() {
        val parts = listOf<Array<out ComponentInfo>?>(app.activities, app.services, app.receivers, app.providers).flatMap { it.orEmpty().toList() }
        assertEquals(setOf(MainActivity::class.java.name, SignInReturnActivity::class.java.name), parts.filter { it.exported }.map { it.name }.toSet())
    }

    @Test
    fun onlyInternetAndLocalReminders() {
        val asked = app.requestedPermissions.orEmpty().filterNot { it.startsWith(context.packageName) }
        assertEquals(setOf("android.permission.INTERNET", "android.permission.POST_NOTIFICATIONS", "android.permission.RECEIVE_BOOT_COMPLETED"), asked.toSet())
        val receiver = listOf(ReminderReceiver::class.java.name)
        assertEquals(receiver, app.receivers.orEmpty().map { it.name })
        for (action in listOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_MY_PACKAGE_REPLACED)) {
            val intent = Intent(action).setPackage(context.packageName)
            assertEquals(action, receiver, context.packageManager.queryBroadcastReceivers(intent, 0).map { it.activityInfo.name })
        }
        assertEquals(ActivityInfo.LAUNCH_SINGLE_TOP, app.activities.orEmpty().single { it.exported }.launchMode)
    }

    @Test
    fun nothingIsBackedUp() {
        assertEquals(0, context.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP)
    }
}
