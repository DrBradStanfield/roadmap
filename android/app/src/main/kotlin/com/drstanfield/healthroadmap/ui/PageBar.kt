package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.health.SharedWords

@Composable
fun PageBar(title: String?, back: (() -> Unit)?, ready: Boolean = true, backLabel: String = SharedWords.BACK, action: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        back?.let { IconButton(it, enabled = ready) { Icon(painterResource(R.drawable.arrow_back), backLabel) } }
        title?.let { Text(it, Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge) }
        action()
    }
}
