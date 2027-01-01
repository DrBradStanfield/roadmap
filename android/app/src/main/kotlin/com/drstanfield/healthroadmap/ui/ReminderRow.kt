package com.drstanfield.healthroadmap.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.QuestionWords
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.reminders.Permission
import com.drstanfield.healthroadmap.reminders.ReminderEvent.*
import com.drstanfield.healthroadmap.reminders.ReminderMode.Refused
import com.drstanfield.healthroadmap.reminders.ReminderMode.Asking
import com.drstanfield.healthroadmap.reminders.Reminders
import com.drstanfield.healthroadmap.reminders.Restrictions
import com.drstanfield.healthroadmap.reminders.notificationSettings
import com.drstanfield.healthroadmap.reminders.permissionAsked
import com.drstanfield.healthroadmap.reminders.unusedAppSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun reminderSwitch(store: RecordStore): (Boolean) -> Unit {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val reminders = store.reminders ?: return {}
    fun finish(granted: Boolean) {
        val ask = reminders.view.value.mode as? Asking ?: return
        scope.launch(start = CoroutineStart.UNDISPATCHED) { store.remind(Asked(ask.attempt, granted, null, ask.epoch, null)) }
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        context.permissionAsked()
        finish(granted)
    }
    return { on ->
        scope.launch {
            if (!on) return@launch store.remind(TappedOff)
            val attempt = System.nanoTime()
            try {
                store.remind(TappedOn(attempt))
            } catch (stopped: CancellationException) {
                // The store still runs the tap after this activity loses its launcher.
                withContext(NonCancellable) { store.remind(Asked(attempt, false, null, null, null)) }
                throw stopped
            }
            val state = reminders.view.value
            if ((state.mode as? Asking)?.attempt == attempt) when (state.permission) {
                Permission.Allowed -> finish(true)
                Permission.Ask -> if (Build.VERSION.SDK_INT >= 33) launcher.launch(Manifest.permission.POST_NOTIFICATIONS) else finish(false)
                Permission.Settings -> finish(false)
            }
        }
    }
}

@Composable
internal fun ReminderRow(reminders: Reminders, words: QuestionWords.Reminders, toggle: (Boolean) -> Unit) {
    val state by reminders.view.collectAsState()
    val context = LocalContext.current
    if (state.mode == Refused) {
        val page = pageWords()
        fun close() = toggle(false)
        AlertDialog(
            onDismissRequest = ::close,
            title = { Text(page.notificationsOff) },
            text = { Text(page.allowNotifications) },
            confirmButton = {
                TextButton({
                    close()
                    context.notificationSettings()
                }) { Text(words.openSettings) }
            },
            dismissButton = { TextButton(::close) { Text(page.ok) } },
        )
    }
    val on = state.mode.consent != null
    val ready = state.mode !is Asking
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
        Row(Modifier.toggleable(on, enabled = ready, role = Role.Switch, onValueChange = toggle), verticalAlignment = Alignment.CenterVertically) {
            Text(words.toggle, Modifier.weight(1f))
            Switch(on, null, enabled = ready)
        }
        if (state.permission == Permission.Settings) {
            TextButton({ context.notificationSettings() }) { Text(words.settings) }
        }
        if (state.restrictions == Restrictions.Active) {
            Quiet(words.unused)
            TextButton({ context.unusedAppSettings() }) { Text(words.openSettings) }
        }
        state.items.forEach { Beside(it.label, it.dueText) }
        Quiet(words.detail)
    }
}
