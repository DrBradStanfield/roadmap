package com.drstanfield.healthroadmap.ui

import android.app.UiModeManager
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.drstanfield.healthroadmap.bridge.TopicBand
import com.drstanfield.healthroadmap.figures.Shade

/** The iPhone app's own colours: its accent, and the system's grouped page and card. */
private val light = lightColorScheme(
    primary = Color(0xFF0B7A55), onPrimary = Color.White, secondaryContainer = Color(0xFFE1EFEA), onSecondaryContainer = Color(0xFF0B7A55),
    background = Color(0xFFF2F2F7), onBackground = Color.Black, surface = Color.White, onSurface = Color.Black,
    surfaceVariant = Color(0xFFF2F2F7), onSurfaceVariant = Color(0xFF636366), outlineVariant = Color(0xFFD1D1D6), error = Color(0xFFB91C1C),
    surfaceContainer = Color.White, surfaceContainerHigh = Color.White,
)
private val dark = darkColorScheme(
    primary = Color(0xFF33D18F), onPrimary = Color.Black, secondaryContainer = Color(0xFF1F3A2F), onSecondaryContainer = Color(0xFF33D18F),
    background = Color.Black, onBackground = Color.White, surface = Color(0xFF1C1C1E), onSurface = Color.White,
    surfaceVariant = Color(0xFF2C2C2E), onSurfaceVariant = Color(0xFFAEAEB2), outlineVariant = Color(0xFF38383A), error = Color(0xFFF87171),
    surfaceContainer = Color(0xFF2C2C2E), surfaceContainerHigh = Color(0xFF2C2C2E),
)

private fun words(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) = TextStyle(fontSize = size.sp, lineHeight = line.sp, fontWeight = weight)

private val sizes = Typography(
    headlineLarge = words(34, 41, FontWeight.Bold),
    headlineMedium = words(28, 34, FontWeight.Bold),
    titleLarge = words(20, 25, FontWeight.SemiBold),
    titleMedium = words(17, 22, FontWeight.SemiBold),
    titleSmall = words(15, 20, FontWeight.SemiBold),
    bodyLarge = words(17, 23),
    bodyMedium = words(15, 21),
    bodySmall = words(13, 18),
    labelSmall = words(12, 16),
)

val LocalDark = compositionLocalOf { false }
private val LocalStrong = compositionLocalOf { false }

@Composable
@ReadOnlyComposable
fun shade() = Shade(LocalDark.current, LocalStrong.current)

/** Android's contrast setting: 0 is standard, 0.5 medium and 1 high. */
@Composable
@ReadOnlyComposable
private fun asksForContrast(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && LocalContext.current.getSystemService(UiModeManager::class.java).contrast >= 0.5f

@Composable
fun RoadmapTheme(dark: Boolean = isSystemInDarkTheme(), strong: Boolean = asksForContrast(), content: @Composable () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    CompositionLocalProvider(
        LocalDark provides dark, LocalStrong provides strong,
        LocalDates provides remember(locale) { Dates(locale) }, LocalPageWords provides rememberPageWords(),
    ) {
        MaterialTheme(colorScheme = colours(dark), typography = sizes, content = content)
    }
}

fun colours(isDark: Boolean): ColorScheme = if (isDark) dark else light

/** The iPhone's colour for a priority. */
@Composable
@ReadOnlyComposable
fun tone(priority: String?): Color = when (priority) {
    "attention" -> if (LocalDark.current) Color(0xFFFB923C) else Color(0xFFB43C00)
    "urgent" -> MaterialTheme.colorScheme.error
    else -> MaterialTheme.colorScheme.onSurfaceVariant
}

/** Null unless the engine sent "#RRGGBB". */
fun colourOf(hex: String?): Color? =
    hex?.takeIf { Regex("#[0-9a-fA-F]{6}").matches(it) }?.let { Color(0xFF000000 or it.drop(1).toLong(16)) }

@Composable
@ReadOnlyComposable
fun TopicBand?.colour(): Color? = colourOf(if (LocalDark.current) this?.dark else this?.light)
