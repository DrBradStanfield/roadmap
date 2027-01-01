package com.drstanfield.healthroadmap

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import android.os.Process
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle

class RestartSpike : MainActivity() {
    private val request = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (lifecycle.currentState != Lifecycle.State.RESUMED || !hasWindowFocus()) {
                resultCode = 42
                return
            }
            startActivity(Intent.makeRestartActivityTask(ComponentName(context, MainActivity::class.java)).putExtra(MainActivity.SAMPLE, true))
            Process.killProcess(Process.myPid())
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        intent.putExtra(MainActivity.SAMPLE, true)
        super.onCreate(savedInstanceState)
        ContextCompat.registerReceiver(
            this, request, IntentFilter("$packageName.SPIKE"), "android.permission.DUMP", null, ContextCompat.RECEIVER_EXPORTED,
        )
    }

    override fun onDestroy() {
        unregisterReceiver(request)
        super.onDestroy()
    }
}
