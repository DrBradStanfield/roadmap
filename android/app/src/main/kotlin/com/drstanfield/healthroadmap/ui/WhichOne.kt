package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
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
    Column(modifier) {
        Quiet(words.whichOne, Modifier.clearAndSetSemantics {})
        WordsBox(
            brand.pending?.text ?: (brand as? Brand.Editing)?.text ?: saved,
            words.placeholder,
            Modifier.fillMaxWidth().onFocusChanged { if (!it.isFocused) send(Brand.Event.Leave) },
            KeyboardOptions(imeAction = ImeAction.Done),
            label = words.whichOne,
            enabled = ready && brand.pending == null,
            actions = KeyboardActions(onDone = { focus.clearFocus() }),
        ) { send(Brand.Event.Typed(it)) }
    }
}
