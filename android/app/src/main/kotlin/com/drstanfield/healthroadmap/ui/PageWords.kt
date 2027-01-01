package com.drstanfield.healthroadmap.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import com.drstanfield.healthroadmap.engine.ResolvedWords
import com.drstanfield.healthroadmap.engine.packagedWords
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
internal class PageWords(
    val editTestHint: String,
    val stopHint: String,
    val addHint: String,
    val healthConnected: String,
    val correct: String,
    val correctionHint: String,
    val guideHint: String,
    val browserHint: String,
    val uploadHint: String,
    val undoHint: String,
    val settings: String,
    val record: String,
    val notificationsOff: String,
    val allowNotifications: String,
    val ok: String,
    val uploadTip: String,
    val move: String,
    val moveHint: String,
    val moveFailed: String,
    val moveChanged: String,
    val exportTitle: String,
    val exportFailed: String,
    val fileName: String,
    val warning: String,
    val parent: String,
    val derived: String,
    val results: String,
    val failed: String,
    val held: String,
    val lab: String,
    val unavailable: String,
)

internal val LocalPageWords = staticCompositionLocalOf<PageWords> { error("Missing RoadmapTheme") }

@Composable
internal fun pageWords() = LocalPageWords.current

@Composable
internal fun rememberPageWords(): PageWords {
    val assets = LocalContext.current.assets
    return remember(assets) { assets.open("page-words.json").use { Json { ignoreUnknownKeys = true }.decodeFromString<PageWords>(it.readBytes().decodeToString()) } }
}

internal val LocalPhoneWords = staticCompositionLocalOf<ResolvedWords?> { null }

@Composable
internal fun phoneWord(key: String) = phoneWords().phoneWord(key)

@Composable
internal fun phoneWords(): ResolvedWords {
    LocalPhoneWords.current?.let { return it }
    val assets = LocalContext.current.assets
    return remember(assets) { ResolvedWords(assets.packagedWords()) }
}
