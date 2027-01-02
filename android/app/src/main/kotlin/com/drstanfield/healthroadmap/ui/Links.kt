package com.drstanfield.healthroadmap.ui

import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.annotation.DrawableRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.health.isSourceLink

/** Opens in the browser. An address that is not HTTPS is plain words. */
@Composable
fun SourceLink(label: String, url: String) {
    val browser = LocalUriHandler.current
    val linked = isSourceLink(url)
    val colour = if (linked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
    val press = if (linked) Modifier.clickable(onClickLabel = pageWords().browserHint) { runCatching { browser.openUri(url) } } else Modifier
    Row(
        press.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (linked) Symbol(R.drawable.open_in_new, colour, 18.dp)
        Text(label, style = MaterialTheme.typography.bodySmall, color = colour)
    }
}

internal fun Modifier.spokenAction(hint: String?) = if (hint == null) this else semantics { onClick(label = hint, action = null) }

@Composable
fun OpensPage(label: String, style: TextStyle = MaterialTheme.typography.bodyLarge, inset: Dp = 16.dp, ready: Boolean = true, under: String? = null, hint: String? = null, open: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(ready, onClickLabel = hint, onClick = open).heightIn(min = 52.dp).padding(horizontal = inset, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(label, style = style)
            under?.let { Quiet(it) }
        }
        Symbol(R.drawable.chevron_right, MaterialTheme.colorScheme.onSurfaceVariant, 20.dp)
    }
}

/** Decoration: TalkBack passes over it. */
@Composable
fun Symbol(@DrawableRes drawing: Int, colour: Color, side: Dp, modifier: Modifier = Modifier) {
    Icon(painterResource(drawing), contentDescription = null, modifier.size(side), tint = colour)
}
