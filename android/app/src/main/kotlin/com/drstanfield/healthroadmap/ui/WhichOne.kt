package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import com.drstanfield.healthroadmap.bridge.SupplementListWords
import com.drstanfield.healthroadmap.entry.Unprinted

internal sealed interface Brand {
    data object Reading : Brand
    data class Editing(val text: String) : Unprinted(), Brand

    sealed interface Event {
        data class Typed(val text: String) : Unprinted(), Event
        data object Leave : Event
    }

    fun transition(event: Event, saved: String): Pair<Brand, String?> = when (event) {
        is Event.Typed -> Editing(event.text) to null
        Event.Leave -> Reading to (this as? Editing)?.text?.takeUnless { it == saved }
    }
}

@Composable
internal fun WhichOne(words: SupplementListWords, saved: String, ready: Boolean, modifier: Modifier, rename: (String) -> Unit) {
    val focus = LocalFocusManager.current
    var brand by remember { mutableStateOf<Brand>(Brand.Reading) }
    fun send(event: Brand.Event) {
        val (next, change) = brand.transition(event, saved)
        brand = next
        change?.let(rename)
    }
    Column(modifier) {
        Quiet(words.whichOne, Modifier.clearAndSetSemantics {})
        OutlinedTextField(
            (brand as? Brand.Editing)?.text ?: saved,
            { send(Brand.Event.Typed(it)) },
            Modifier.fillMaxWidth().semantics { contentDescription = words.whichOne }.onFocusChanged {
                if (!it.isFocused) send(Brand.Event.Leave)
            },
            enabled = ready,
            placeholder = { Text(words.placeholder) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
        )
    }
}
