package com.drstanfield.healthroadmap.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.drstanfield.healthroadmap.R
import com.drstanfield.healthroadmap.bridge.LibraryFigurePlace
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibrarySource
import com.drstanfield.healthroadmap.bridge.QuestionCard
import com.drstanfield.healthroadmap.health.GuideRead
import com.drstanfield.healthroadmap.health.Page
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.health.piece
import com.drstanfield.healthroadmap.health.readingWidth
import com.drstanfield.healthroadmap.health.words

@Composable
fun QuestionPage(card: QuestionCard, guide: LibraryLink?, open: (Page) -> Unit) = Reader {
    Lead(card.label, card.lead)
    card.intro?.let { Prose(it) }
    card.sections.forEach { section ->
        Section(section.heading) { section.blocks.forEach { block -> block.piece()?.let { ReadingPiece(it) } } }
    }
    Sources(card.sources, folded = card.foldSources == true)
    guide?.let { OpensPage(it.words, inset = 0.dp, hint = pageWords().guideHint) { open(Page.Guide(it)) } }
}

@Composable
internal fun MissingGuide() {
    Column(Modifier.fillMaxSize(), Arrangement.spacedBy(12.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Icon(painterResource(R.drawable.books), null, Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(pageWords().unavailable, Modifier.padding(horizontal = 20.dp), style = MaterialTheme.typography.titleLarge)
    }
}

@Composable
fun GuidePage(read: GuideRead) = Reader(readingWidth(LocalDensity.current.fontScale).dp + 40.dp) {
    val colours = MaterialTheme.colorScheme
    Column {
        Text(read.page.group.uppercase(), Modifier.padding(bottom = 6.dp), colours.onSurfaceVariant,
            style = MaterialTheme.typography.labelLarge, letterSpacing = 0.8.sp, fontWeight = FontWeight.SemiBold)
        Text(read.page.title, Modifier.padding(bottom = 16.dp).semantics { heading() },
            style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
        Text(read.page.summary, Modifier.drawBehind {
            drawRoundRect(colours.primary, size = Size(3.dp.toPx(), size.height), cornerRadius = CornerRadius(2.dp.toPx()))
        }.padding(start = 14.dp), style = MaterialTheme.typography.titleLarge.copy(fontWeight = MaterialTheme.typography.bodyLarge.fontWeight))
    }
    read.reading.sections.forEach { section ->
        Section(section.heading, urgent = section.urgent == true) {
            val loop = loopOf(section.figure?.let(read.figures::get))
            val leads = section.figurePlace == LibraryFigurePlace.LEADS
            if (loop != null && leads) FigureStage(loop, Modifier.padding(bottom = 6.dp))
            section.pieces.forEach { ReadingPiece(it, loop) }
            if (loop != null && !leads) FigureStage(loop, Modifier.padding(top = 6.dp))
        }
    }
    Sources(read.page.sources, folded = read.reading.foldSources == true)
}

@Composable
internal fun Reader(width: Dp = 640.dp, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.run { if (LocalDark.current) background else surface }).verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
        Column(
            Modifier.widthIn(max = width).windowInsetsPadding(WindowInsets.navigationBars).padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 32.dp),
            Arrangement.spacedBy(28.dp),
        ) { content() }
    }
}

@Composable
private fun Lead(title: String, lead: String) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
        Text(lead, style = MaterialTheme.typography.titleLarge.copy(fontWeight = MaterialTheme.typography.bodyLarge.fontWeight), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun Section(heading: String, urgent: Boolean = false, content: @Composable () -> Unit) {
    val colours = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(heading, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, color = if (urgent) colours.error else colours.onSurface)
        content()
    }
}

@Composable
private fun Sources(sources: List<LibrarySource>, folded: Boolean) {
    if (sources.isEmpty()) return
    Column {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        if (folded) {
            Opening(SharedWords.SOURCES, inset = 0.dp) { Column { sources.forEach { SourceLink(it.label, it.url) } } }
        } else {
            Text(SharedWords.SOURCES, Modifier.padding(top = 16.dp).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
            sources.forEach { SourceLink(it.label, it.url) }
        }
    }
}
