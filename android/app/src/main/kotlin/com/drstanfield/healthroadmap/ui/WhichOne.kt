package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.input.ImeAction
import com.drstanfield.healthroadmap.bridge.SupplementListWords
import com.drstanfield.healthroadmap.supplements.Brand

@Composable
internal fun WhichOne(words: SupplementListWords, brand: Brand, saved: String, ready: Boolean, modifier: Modifier, send: (Brand.Event) -> Unit) {
    val focus = LocalFocusManager.current
    // A field drawn again first reports that it has no focus. Only one that had it has been left.
    var held by remember { mutableStateOf(false) }
    Column(modifier) {
        Quiet(words.whichOne, Modifier.clearAndSetSemantics {})
        WordsBox(
            brand.pending?.text ?: (brand as? Brand.Editing)?.text ?: saved,
            words.placeholder,
            Modifier.fillMaxWidth().onFocusChanged {
                if (held && !it.isFocused) send(Brand.Event.Leave)
                held = it.isFocused
            },
            KeyboardOptions(imeAction = ImeAction.Done),
            label = words.whichOne,
            enabled = ready && brand.pending == null,
            actions = KeyboardActions(onDone = { focus.clearFocus() }),
        ) { send(Brand.Event.Typed(it)) }
    }
}
