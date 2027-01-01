package com.drstanfield.healthroadmap

import android.content.Intent
import org.xmlpull.v1.XmlPullParser
import android.content.pm.ApplicationInfo
import android.content.pm.ComponentInfo
import android.content.pm.PackageManager
import androidx.core.content.FileProvider
import androidx.test.platform.app.InstrumentationRegistry
import com.drstanfield.healthroadmap.reminders.ReminderReceiver
import java.io.File
import com.drstanfield.healthroadmap.cloud.SignInReturnActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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

    /** US-83 AC20 */
    @Test fun captureIsPrivateAndSeparate() {
        val authority = "${context.packageName}.capture"
        val provider = app.providers.orEmpty().single { it.authority == authority }
        assertEquals(com.drstanfield.healthroadmap.upload.CaptureProvider::class.java.name, provider.name)
        assertFalse(provider.exported)
        assertTrue(provider.grantUriPermissions)
        fun accepts(path: String) = runCatching {
            FileProvider.getUriForFile(context, authority, File(context.cacheDir, path))
        }.isSuccess
        assertTrue(accepts("upload-camera/example/item"))
        assertFalse(accepts("exports/example/item"))
        assertFalse(accepts("uploads/example/item"))
    }

    @Test
    fun onlyTheExportFolderCanBeShared() {
        val authority = "${context.packageName}.export"
        val provider = app.providers.orEmpty().single { it.authority == authority }
        assertEquals(FileProvider::class.java.name, provider.name)
        assertFalse(provider.exported)
        assertTrue(provider.grantUriPermissions)
        fun accepts(file: File) = runCatching { FileProvider.getUriForFile(context, authority, file) }.isSuccess
        assertTrue(accepts(File(context.cacheDir, "exports/example/item")))
        assertFalse(accepts(File(context.cacheDir, "upload-camera/example/item")))
        assertFalse(accepts(File(context.cacheDir, "other")))
        assertFalse(accepts(File(context.filesDir, "record")))
        assertFalse(accepts(File(context.noBackupFilesDir, "record")))
    }

    @Test
    fun onlyInternetNetworkStateAndLocalReminders() {
        val asked = app.requestedPermissions.orEmpty().filterNot { it.startsWith(context.packageName) }
        assertEquals(setOf("android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", "android.permission.POST_NOTIFICATIONS", "android.permission.RECEIVE_BOOT_COMPLETED"), asked.toSet())
        val receiver = listOf(ReminderReceiver::class.java.name)
        assertEquals(receiver, app.receivers.orEmpty().map { it.name })
        for (action in listOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_MY_PACKAGE_REPLACED)) {
            val intent = Intent(action).setPackage(context.packageName)
            assertEquals(action, receiver, context.packageManager.queryBroadcastReceivers(intent, 0).map { it.activityInfo.name })
        }
    }

    /** US-83 AC21. The same manifest ships with either value of the Drive flag. */
    @Test fun onlyTheAppCanLaunchOrRunAService() {
        assertEquals(setOf(MainActivity::class.java.name, SignInReturnActivity::class.java.name), app.activities.orEmpty().map { it.name }.toSet())
        assertEquals(listOf("${context.packageName}.record.StoppedSaveService"), app.services.orEmpty().map { it.name })
        val queries = mutableListOf<String>()
        context.assets.openXmlResourceParser("AndroidManifest.xml").use { xml ->
            while (xml.next() != XmlPullParser.END_DOCUMENT) {
                if (xml.eventType != XmlPullParser.START_TAG || xml.name != "queries") continue
                val depth = xml.depth
                while (xml.next() != XmlPullParser.END_TAG || xml.depth != depth) {
                    if (xml.eventType == XmlPullParser.START_TAG) {
                        val name = xml.getAttributeValue("http://schemas.android.com/apk/res/android", "name")
                        queries += "${xml.name}=$name"
                    }
                }
            }
        }
        assertEquals(listOf("package=com.google.android.gms", "intent=null", "action=android.support.customtabs.action.CustomTabsService").sorted(), queries.sorted())
    }

    @Test
    fun nothingIsBackedUp() {
        assertEquals(0, context.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP)
    }
}
