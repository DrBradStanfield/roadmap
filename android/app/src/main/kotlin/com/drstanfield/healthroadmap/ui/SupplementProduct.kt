package com.drstanfield.healthroadmap.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.drstanfield.healthroadmap.bridge.PlanReference
import com.drstanfield.healthroadmap.bridge.SupplementInsideRow
import com.drstanfield.healthroadmap.bridge.SupplementProductCard
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
internal class ProductControls(val close: String, val sources: String, val why: String, val address: String) {
    fun allows(url: String) = Regex(address).matches(url.lowercase())
}

@Composable
internal fun productControls(): ProductControls {
    val assets = LocalContext.current.assets
    return remember(assets) {
        assets.open("product-controls.json").bufferedReader().use { Json.decodeFromString<ProductControls>(it.readText()) }
    }
}

@Composable
internal fun ProductBody(product: SupplementProductCard, inside: String, close: () -> Unit, confirm: @Composable () -> Unit) {
    val controls = productControls()
    val action = Modifier.semantics { customActions = listOf(CustomAccessibilityAction(controls.close) { close(); true }) }
    val head = product.headline != null || product.subline != null
    val beside = !head && product.lines.isNotEmpty()
    val safety = @Composable {
        product.safety.orEmpty().forEach {
            Text(it, action.fillMaxWidth().background(MaterialTheme.colorScheme.secondaryContainer, RoundedCornerShape(12.dp)).padding(12.dp),
                color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.bodyMedium)
        }
    }
    val lines = @Composable { product.lines.forEach { Text(it, action, style = MaterialTheme.typography.bodyMedium) } }
    if (beside) safety()
    WithPhoto(product.image) {
        when {
            head -> {
                product.headline?.let { Text(it, action, style = MaterialTheme.typography.titleSmall) }
                product.subline?.let { Text(it, action, style = MaterialTheme.typography.bodyMedium) }
            }
            beside -> lines()
            else -> safety()
        }
    }
    if (head) safety()
    confirm()
    product.points.forEach {
        Text(it.text, action, style = MaterialTheme.typography.bodyMedium)
        ProductSources(it.sources, controls)
    }
    if (!beside) lines()
    product.link?.takeIf { controls.allows(it.url) }?.let { SourceLink(it.label, it.url) }
    if (product.inside.isNotEmpty()) {
        Text(inside, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp))) {
            product.inside.forEach { Inside(it, controls) }
        }
    }
}

@Composable
private fun WithPhoto(name: String?, words: @Composable () -> Unit) {
    val assets = LocalContext.current.assets
    val photo = remember(name, assets) {
        name?.takeUnless { '/' in it }?.let {
            runCatching { assets.open(it).use { input -> BitmapFactory.decodeStream(input)?.asImageBitmap() } }.getOrNull()
        }
    }
    if (photo == null) return words()
    val image = @Composable {
        Image(photo, null, Modifier.testTag("supplement.photo").size(104.dp).background(Color.White, RoundedCornerShape(12.dp)).padding(6.dp))
    }
    if (largeText()) {
        image()
        words()
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            image()
            Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) { words() }
        }
    }
}

@Composable
private fun Inside(row: SupplementInsideRow, controls: ProductControls) {
    val inset = if (largeText()) 6.dp else 16.dp
    val note = @Composable {
        row.note?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        ProductSources(row.sources.orEmpty(), controls)
    }
    val card = row.card
    if (card == null) {
        Column(Modifier.padding(inset), Arrangement.spacedBy(4.dp)) {
            Text(row.title, style = MaterialTheme.typography.titleSmall)
            note()
        }
    } else {
        Opening(row.title, inset = inset, marked = controls.sources.takeUnless { card.references.isNullOrEmpty() }) {
            SuggestionDetails(card, product = controls)
            note()
        }
    }
}

@Composable
internal fun ProductSources(references: List<PlanReference>, controls: ProductControls) {
    if (references.isEmpty()) return
    Opening(controls.sources, header = Modifier.testTag("supplement.sources"), inset = 0.dp) {
        Column { references.forEach { SourceLink(it.label, it.url) } }
    }
}
