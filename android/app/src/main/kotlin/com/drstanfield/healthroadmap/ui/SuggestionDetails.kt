package com.drstanfield.healthroadmap.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.PlanReference
import com.drstanfield.healthroadmap.bridge.Suggestion
import com.drstanfield.healthroadmap.health.SharedWords

/** Never cut the description: a cut line could drop its qualification. */
@Composable
internal fun SuggestionDetails(suggestion: Suggestion, loop: FigureLoop? = suggestion.loop(), product: ProductControls? = null) {
    if (suggestion.description.isNotEmpty()) Text(suggestion.description, style = MaterialTheme.typography.bodyMedium)
    suggestion.figure?.let { CardFigureView(it, loop) }
    suggestion.ingredients?.let { Bullets(it, MaterialTheme.typography.bodyMedium) }
    suggestion.link?.let { url -> Uri.parse(url).host?.let { SourceLink(it, url) } }
    Evidence(suggestion.guidelines.orEmpty(), suggestion.reason, suggestion.references.orEmpty(), product)
}

@Composable
fun Suggestion.loop(): FigureLoop? = loopOf(figure?.let { figureOf(it.figure) })

@Composable
private fun Evidence(guidelines: List<String>, reason: String?, references: List<PlanReference>, product: ProductControls?) {
    if (guidelines.isNotEmpty()) Tags(guidelines)
    if (reason != null || (product == null && references.isNotEmpty())) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                if (reason.isNullOrEmpty()) product?.sources ?: SharedWords.SOURCES else product?.why ?: SharedWords.WHY,
                Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleSmall,
            )
            reason?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        }
    }
    if (product != null) ProductSources(references, product)
    else if (references.isNotEmpty()) Column { references.forEach { SourceLink(it.label, it.url) } }
}

@Composable
private fun Tags(guidelines: List<String>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        guidelines.forEach {
            Text(
                it,
                Modifier.background(MaterialTheme.colorScheme.secondaryContainer, CircleShape).padding(horizontal = 10.dp, vertical = 3.dp),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSecondaryContainer,
            )
        }
    }
}
