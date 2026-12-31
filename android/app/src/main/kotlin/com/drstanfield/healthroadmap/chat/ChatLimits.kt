package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.entry.Unprinted

internal object ChatLimits {
    const val maxChars = 8000
    data class Edit(val text: String, val cut: Boolean) : Unprinted()

    fun edit(text: String) = Edit(cut(text, maxChars), text.length > maxChars)

    fun cut(text: String, max: Int): String {
        if (text.length <= max) return text
        return text.take(if (max > 0 && text[max - 1].isHighSurrogate()) max - 1 else max)
    }
}
