package com.drstanfield.healthroadmap

import android.content.Intent
import android.content.IntentSender
import android.os.Bundle
import com.drstanfield.healthroadmap.record.RecordStore

internal class DriveActivity : MainActivity() {
    companion object {
        var open: () -> RecordStore = { error("No store") }
        var launch: (Int) -> Unit = {}
    }

    var afterSave: () -> Unit = {}

    override fun openStore() = open()

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        afterSave()
    }

    override fun startIntentSenderForResult(
        intent: IntentSender, requestCode: Int, fillInIntent: Intent?, flagsMask: Int,
        flagsValues: Int, extraFlags: Int, options: Bundle?,
    ) = launch(requestCode)
}
