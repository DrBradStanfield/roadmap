package com.drstanfield.healthroadmap.healthconnect

import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.health.connect.client.HealthConnectClient
import com.drstanfield.healthroadmap.ui.RoadmapTheme
import org.json.JSONObject

class PermissionsRationaleActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val table = assets.open("shared-constants.json").bufferedReader().use { JSONObject(it.readText()) }
        val words = table.getJSONObject("liveDisplay").getJSONObject("words")
        val settings = table.getJSONObject("reminderWords").getString("openSettings")
        setContent {
            RoadmapTheme {
                Surface {
                    Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp)) {
                        for (key in listOf("permission", "sleep", "fitness", "disclosure", "history", "erase")) {
                            Text(words.getString(key), Modifier.padding(bottom = 16.dp))
                        }
                        Button(onClick = { openHealth() }) { Text(settings) }
                    }
                }
            }
        }
    }
}

internal fun ComponentActivity.openHealth(reason: Availability.Missing? = null) {
    val intent = healthIntent(reason, Build.VERSION.SDK_INT) ?: return
    runCatching { startActivity(intent) }
}

internal fun healthIntent(reason: Availability.Missing?, api: Int): Intent? {
    val settings = Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)
    return when (reason) {
        Availability.Missing.Install, Availability.Missing.Update ->
            if (api >= 34) settings else Intent(Intent.ACTION_VIEW, android.net.Uri.parse("market://details?id=$provider"))
                .setPackage("com.android.vending")
        Availability.Missing.Unsupported -> null
        null -> settings
    }
}
