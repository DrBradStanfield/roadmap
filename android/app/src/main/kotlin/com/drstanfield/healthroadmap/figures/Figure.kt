package com.drstanfield.healthroadmap.figures

import androidx.compose.ui.graphics.Color
import com.drstanfield.healthroadmap.bridge.FigureInkValues
import com.drstanfield.healthroadmap.bridge.LibraryFigureArt
import com.drstanfield.healthroadmap.ui.colourOf

/** Which of a figure's colours are drawn. `strong` is for a person who asks for more contrast. */
data class Shade(val dark: Boolean, val strong: Boolean)

/** One of the library's drawings as the engine sends it. `minimumStroke` is in dp. With no `label` TalkBack passes over it. */
class Figure private constructor(
    val scene: FigureScene,
    private val palette: Map<String, FigureInkValues>,
    private val contrastWeight: Double,
    val minimumStroke: Double,
    val miterLimit: Double?,
    val label: String?,
    val pauseLabel: String?,
) {
    init {
        require(contrastWeight > 0 && minimumStroke >= 0 && (miterLimit == null || miterLimit > 0))
        require(palette.values.all { ink -> listOf(ink.light, ink.dark, ink.strongLight, ink.strongDark).all { colourOf(it) != null } })
        require(palette.keys.containsAll(scene.colours + TOP + BOTTOM))
    }

    fun weight(shade: Shade): Double = if (shade.strong) contrastWeight else 1.0

    /** A name the engine does not send, as a later legend's could be, shows nothing. */
    fun colour(name: String, shade: Shade): Color {
        val ink = palette[name] ?: return Color.Transparent
        val hex = if (shade.dark) { if (shade.strong) ink.strongDark else ink.dark } else if (shade.strong) ink.strongLight else ink.light
        return checkNotNull(colourOf(hex))
    }

    fun ground(shade: Shade): List<Color> = listOf(colour(TOP, shade), colour(BOTTOM, shade))

    companion object {
        private const val TOP = "groundTop"
        private const val BOTTOM = "groundBottom"

        /** Null for a scene this app cannot read. Its words stay. */
        fun of(art: LibraryFigureArt): Figure? = try {
            Figure(FigureScene.read(art.scene), art.palette, art.contrastWeight, art.minimumStroke, art.miterLimit, art.figureLabel, art.pauseLabel)
        } catch (_: IllegalArgumentException) {
            null
        } catch (_: NoSuchElementException) {
            null
        }
    }
}
