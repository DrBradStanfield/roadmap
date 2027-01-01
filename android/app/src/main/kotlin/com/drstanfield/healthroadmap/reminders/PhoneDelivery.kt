package com.drstanfield.healthroadmap.reminders

import android.app.AlarmManager
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.core.content.IntentCompat
import androidx.core.content.PackageManagerCompat
import androidx.core.content.UnusedAppRestrictionsConstants
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.backgroundStore
import java.time.ZonedDateTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

private const val CHANNEL = "reminders"
internal const val OPEN_HEALTH = "com.drstanfield.healthroadmap.OPEN_HEALTH"

internal class PhoneDelivery(private val app: Application) : Delivery {
    private val alarms = checkNotNull(app.getSystemService(AlarmManager::class.java))
    private val notices = checkNotNull(app.getSystemService(NotificationManager::class.java))
    private val words by lazy { app.assets.open("shared-constants.json").bufferedReader().use { QuestionWords.read(it.readText()).reminderWords } }

    override fun restrictions(): Restrictions {
        if (Build.VERSION.SDK_INT < 31) return Restrictions.None
        val status = runCatching { PackageManagerCompat.getUnusedAppRestrictionsStatus(app).get() }.getOrNull()
        return if (status == UnusedAppRestrictionsConstants.API_31) Restrictions.Active else Restrictions.None
    }

    override fun permission(): Permission {
        notices.createNotificationChannel(NotificationChannel(CHANNEL, words.title, NotificationManager.IMPORTANCE_DEFAULT))
        return when {
            notices.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE -> Permission.Settings
            notices.areNotificationsEnabled() -> {
                app.permissionAsked()
                Permission.Allowed
            }
            Build.VERSION.SDK_INT < 33 || app.getSharedPreferences(CHANNEL, 0).contains("asked") -> Permission.Settings
            else -> Permission.Ask
        }
    }

    private fun alarm() = PendingIntent.getBroadcast(app, 0, Intent(app, ReminderReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)

    override fun cancel() {
        replace(null)
        notices.cancel(1)
    }

    override fun replace(next: ZonedDateTime?) {
        val pending = checkNotNull(alarm())
        if (next == null) {
            alarms.cancel(pending)
            pending.cancel()
        } else alarms.set(AlarmManager.RTC_WAKEUP, next.toInstant().toEpochMilli(), pending)
    }

    override fun post() {
        if (permission() != Permission.Allowed) return
        val tap = Intent(app, MainActivity::class.java).setAction(OPEN_HEALTH)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val notice = Notification.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.calendar)
            .setContentTitle(words.sender)
            .setContentText(words.body)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(app, 0, tap, PendingIntent.FLAG_IMMUTABLE))
            .build()
        notices.notify(1, notice)
    }
}

internal fun Context.unusedAppSettings() {
    startActivity(IntentCompat.createManageUnusedAppRestrictionsIntent(this, packageName))
}

internal fun Context.notificationSettings() {
    startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
}

internal fun Context.permissionAsked() = getSharedPreferences(CHANNEL, 0).edit().putBoolean("asked", true).apply()

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = checkNotNull(goAsync())
        CoroutineScope(Dispatchers.IO).launch {
            try {
                backgroundStore(context.applicationContext as Application).remind(restore = true)
            } finally {
                pending.finish()
            }
        }
    }
}
