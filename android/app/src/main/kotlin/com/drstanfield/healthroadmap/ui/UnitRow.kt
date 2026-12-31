package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.values.UnitMenu

/** A test's unit. A test with more than one opens a menu of them. */
@Composable
fun UnitRow(unit: String, menu: UnitMenu?, ready: Boolean, choose: (String) -> Unit) =
    if (menu == null) Beside(ValueWords.UNIT, unit) else MenuRow(ValueWords.UNIT, unit, menu.names, menu.chosen, ready, choose)

/** A name and its answer, which open a menu of `choices`. One already chosen can be chosen again, to save it after a save that was not confirmed. */
@Composable
fun <T> MenuRow(name: String, answer: String?, choices: Map<T, String>, chosen: T, ready: Boolean, choose: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        Beside(name, answer, Modifier.clickable(ready, role = Role.DropdownList) { open = true }, opens = R.drawable.chevron_down)
        Box(Modifier.align(Alignment.BottomEnd).wrapContentSize()) {
            DropdownMenu(open, { open = false }) {
                for ((choice, words) in choices) {
                    DropdownMenuItem(
                        { Text(words, style = MaterialTheme.typography.bodyLarge) },
                        {
                            open = false
                            choose(choice)
                        },
                        Modifier.semantics { selected = choice == chosen },
                        trailingIcon = if (choice == chosen) { { Icon(painterResource(R.drawable.check_circle), null) } } else null,
                    )
                }
            }
        }
    }
}
