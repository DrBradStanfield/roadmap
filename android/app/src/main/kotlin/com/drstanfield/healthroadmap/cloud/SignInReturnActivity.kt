package com.drstanfield.healthroadmap.cloud

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import com.drstanfield.healthroadmap.BuildConfig
import com.drstanfield.healthroadmap.MainActivity
import com.drstanfield.healthroadmap.dropbox
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

private const val TABS_SERVICE = "android.support.customtabs.action.CustomTabsService"
private const val TABS_SESSION = "android.support.customtabs.extra.SESSION"

/** Where the browser comes back to. Any app can start it, so only an address that ends our own attempt opens the app. */
class SignInReturnActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val address = intent?.dataString.orEmpty()
        // The system may keep the intent, and the address holds the code.
        intent = Intent()
        val app = application
        CoroutineScope(Dispatchers.Main).launch {
            if (BuildConfig.DROPBOX_SYNC && dropbox(app).signIn.returned(address)) {
                app.startActivity(
                    Intent(app, MainActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
                )
            }
            // A task that is only finished keeps the address.
            finishAndRemoveTask()
        }
    }
}

/**
 * Opens `address` in a browser tab over the app. Null when no browser here has tabs. It names the browser,
 * or an installed app that claims the site's links would open instead.
 */
fun signInTab(context: Context, address: String): Intent? {
    val packages = context.packageManager
    val withTabs = packages.queryIntentServices(Intent(TABS_SERVICE), 0).map { it.serviceInfo.packageName }
    val usual = packages.resolveActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")), 0)?.activityInfo?.packageName
    val browser = withTabs.firstOrNull { it == usual } ?: withTabs.firstOrNull() ?: return null
    return Intent(Intent.ACTION_VIEW, Uri.parse(address)).setPackage(browser).putExtras(Bundle().apply { putBinder(TABS_SESSION, null) })
}
