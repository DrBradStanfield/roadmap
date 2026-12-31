package com.drstanfield.healthroadmap

import android.content.pm.ApplicationInfo
import android.content.pm.ComponentInfo
import android.content.pm.PackageManager
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.cloud.SignInReturnActivity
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
    fun internetIsTheOnlyPermissionAskedOfThePhone() {
        val asked = app.requestedPermissions.orEmpty().filterNot { it.startsWith(context.packageName) }
        assertEquals(listOf("android.permission.INTERNET"), asked)
    }

    @Test
    fun nothingIsBackedUp() {
        assertEquals(0, context.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP)
    }
}
