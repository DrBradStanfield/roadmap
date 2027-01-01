package com.drstanfield.healthroadmap.ui

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import com.drstanfield.healthroadmap.RecordModel
import com.drstanfield.healthroadmap.cloud.DriveSignIn
import com.drstanfield.healthroadmap.cloud.SignInState

private const val RESULT = "drive-consent"
private const val EXISTING = "drive-existing"

internal fun RecordModel.saveConsent(out: Bundle) {
    val launched = store.drive?.state?.value as? SignInState.Launched ?: return
    out.putString(if (sheet == SyncSheet.Connect) EXISTING else RESULT, launched.consent.resultKey)
}

internal fun ComponentActivity.restoreConsent(model: RecordModel, saved: Bundle?) {
    val existing = saved?.getString(EXISTING)
    val key = existing ?: saved?.getString(RESULT) ?: return
    val state = model.store.drive?.state?.value
    val live = (state as? SignInState.Launched)?.consent?.resultKey
    if (model.sheet == SyncSheet.Closed && (live == key || state == SignInState.None)) {
        model.sync(if (existing != null) SyncEvent.Existing else SyncEvent.Open)
    }
    if (live == key) return
    // After process death consume the old result without handing it to a new sign-in.
    activityResultRegistry.register(key, this, StartIntentSenderForResult()) {}
}

@Composable
internal fun DriveConsent(drive: DriveSignIn, state: SignInState, returned: (SignInState.Consent, Intent?) -> Unit) {
    val consent = when (state) {
        is SignInState.Consent -> state
        is SignInState.Launched -> state.consent
        else -> return
    }
    val registry = checkNotNull(LocalActivityResultRegistryOwner.current).activityResultRegistry
    DisposableEffect(registry, consent) {
        val launcher = registry.register(consent.resultKey, StartIntentSenderForResult()) { result ->
            if (result.data != null || result.resultCode == Activity.RESULT_CANCELED) returned(consent, result.data)
            else drive.launchFailed(consent)
        }
        if (drive.launch(consent)) {
            try {
                launcher.launch(IntentSenderRequest.Builder(consent.sender()).build())
            } catch (_: Exception) {
                drive.launchFailed(consent)
            }
        }
        onDispose { launcher.unregister() }
    }
}
