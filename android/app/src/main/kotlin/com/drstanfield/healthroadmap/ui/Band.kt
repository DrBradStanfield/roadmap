package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.health.Part

/** One row on its topic's colour, edge to edge: bare, or as one part of a white card. */
@Composable
fun BandRow(part: Part, band: Color = MaterialTheme.colorScheme.background, content: @Composable () -> Unit) {
    val above = if (part.opens) GAP else 0.dp
    val below = if (part.closes) GAP else 0.dp
    Box(Modifier.fillMaxWidth().background(band).padding(start = 16.dp, end = 16.dp, top = above, bottom = below)) {
        if (part == Part.BARE) content() else CardPart(part, content)
    }
}

@Composable
private fun CardPart(part: Part, content: @Composable () -> Unit) {
    val top = if (part.opens) CORNER else 0.dp
    val foot = if (part.closes) CORNER else 0.dp
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(top, top, foot, foot)).background(MaterialTheme.colorScheme.surface)) {
        content()
        if (!part.closes) {
            HorizontalDivider(Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp), thickness = 0.7.dp, color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

private val GAP = 6.dp
private val CORNER = 20.dp
