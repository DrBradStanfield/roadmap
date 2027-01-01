package com.drstanfield.healthroadmap

import android.app.Activity
import android.app.Dialog
import android.graphics.drawable.ColorDrawable
import android.content.res.Configuration
import android.view.View
import android.view.WindowManager.LayoutParams
import com.drstanfield.healthroadmap.Cover.*
import com.drstanfield.healthroadmap.CoverEvent.*

internal sealed interface Cover {
    data object Front : Cover
    data object BehindPrompt : Cover
    data object Covered : Cover
}

internal enum class CoverEvent { Pause, Prompt, Stop, Resume }

internal fun transition(state: Cover, event: CoverEvent): Cover = when (event) {
    Resume -> Front
    Pause, Stop -> Covered
    Prompt -> if (state == Covered) Covered else BehindPrompt
}

internal class PrivacyCover(activity: Activity) {
    // Compose sheets have windows of their own. Keep the keyboard and focus with the underlying window.
    private val sheet = Dialog(activity, android.R.style.Theme_Material_NoActionBar).apply {
        setCancelable(false)
        checkNotNull(window).apply {
            setWindowAnimations(0)
            addFlags(LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCHABLE)
            val night = activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
            val color = if (night == Configuration.UI_MODE_NIGHT_YES) android.R.color.background_dark else android.R.color.background_light
            setBackgroundDrawable(ColorDrawable(activity.getColor(color)))
            setLayout(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
            decorView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
    }
    internal val decor get() = checkNotNull(sheet.window).decorView
    private var state: Cover = Front

    fun send(event: CoverEvent) {
        state = transition(state, event)
        if (state == Covered) sheet.show() else sheet.dismiss()
    }
}
