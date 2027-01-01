package com.drstanfield.healthroadmap.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.BloodTestFound
import com.drstanfield.healthroadmap.entry.Turn
import com.drstanfield.healthroadmap.values.TestSearch
import com.drstanfield.healthroadmap.values.ValuesEvent

/** A list to add from, under the words that search it. */
@Composable
fun SearchPage(title: String, placeholder: String, text: String, turn: Turn, cancel: @Composable () -> Unit, type: (String) -> Unit, rows: LazyListScope.() -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    SheetBar(title, cancel) {}
    WordsBox(text, placeholder, Modifier.fillMaxWidth().padding(16.dp, 8.dp).focusRequester(focus), type = type)
    Problem(turn.entry.problem(), Modifier.padding(horizontal = 16.dp))
    LazyColumn(Modifier.fillMaxSize(), content = rows)
}

/** The iPhone's Add blood test, over the whole screen. */
@Composable
fun TestSearchPage(search: TestSearch, controls: ValueControls) {
    val words = controls.words.bloodTestWords
    val close = { controls.send(ValuesEvent.Closed) }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).navigationBarsPadding().imePadding()) {
        val cancel = @Composable { TextButton(close) { Text(controls.words.entryWords.cancel, style = MaterialTheme.typography.bodyLarge) } }
        SearchPage(words.addTitle, words.search, search.text, search.turn, cancel, { controls.send(ValuesEvent.SearchTyped(it)) }) {
            items(search.found.tests) { test ->
                Beside(test.name, test.units.firstOrNull(), Modifier.clickable(role = Role.Button) { controls.pick(test) }, opens = R.drawable.chevron_right)
            }
            search.found.add?.let { name ->
                item { AddRow(words.addName.replace("{name}", name), search.turn.canSave) { controls.pick(BloodTestFound(null, name, emptyList())) } }
            }
        }
    }
}

/** Words as they are typed. The box itself says its label to TalkBack, empty or filled. */
@Composable
fun WordsBox(
    text: String, placeholder: String, modifier: Modifier, keyboard: KeyboardOptions = KeyboardOptions.Default,
    maxLines: Int = 1, label: String = placeholder, enabled: Boolean = true, actions: KeyboardActions = KeyboardActions.Default,
    type: (String) -> Unit,
) {
    var typed by remember { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    OutlinedTextField(
        if (typed.text == text) typed else TextFieldValue(text, TextRange(text.length)),
        {
            typed = it
            if (it.text != text) type(it.text)
        },
        modifier.semantics { contentDescription = label },
        textStyle = MaterialTheme.typography.bodyLarge,
        placeholder = { Text(placeholder, Modifier.clearAndSetSemantics {}) },
        singleLine = maxLines == 1,
        maxLines = maxLines,
        keyboardOptions = keyboard,
        keyboardActions = actions,
        enabled = enabled,
        shape = RoundedCornerShape(14.dp),
    )
}
