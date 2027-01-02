// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)
@file:UseSerializers(StrictLongSerializer::class, StrictDoubleSerializer::class, StrictBooleanSerializer::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.UseSerializers
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable
data class CardFigure(
    val figure: LibraryFigureKey,
    val legendLabel: String,
    val legend: kotlin.collections.List<CardFigureMark>,
    val steps: kotlin.collections.List<String>
)

@Serializable
data class CardFigureMark(
    val label: String,
    val shape: CardFigureShape,
    val fill: CardFigureShade,
    val edge: CardFigureShade? = null
)

@Serializable
data class CardFigureShade(
    val colour: String,
    val opacity: Double? = null
)

@Serializable
@JvmInline
value class CardFigureShape(val value: String) {
    companion object {
        val DOT = CardFigureShape("dot")
        val BLOCK = CardFigureShape("block")
        val KNOWN: kotlin.collections.List<CardFigureShape> = listOf(DOT, BLOCK)
    }
}

@Serializable
@JvmInline
value class LibraryFigureKey(val value: String) {
    companion object {
        val WAIST_MEASURING = LibraryFigureKey("waistMeasuring")
        val WAIST_HEIGHT = LibraryFigureKey("waistHeight")
        val BLOOD_PRESSURE_CUFF = LibraryFigureKey("bloodPressureCuff")
        val APOB_PARTICLES = LibraryFigureKey("apobParticles")
        val SOLUBLE_FIBRE = LibraryFigureKey("solubleFibre")
        val MUSCLE_PROTEIN = LibraryFigureKey("muscleProtein")
        val COLON_FIBER = LibraryFigureKey("colonFiber")
        val WEEKLY_CARDIO = LibraryFigureKey("weeklyCardio")
        val CHAIR_STAND = LibraryFigureKey("chairStand")
        val KNOWN: kotlin.collections.List<LibraryFigureKey> = listOf(WAIST_MEASURING, WAIST_HEIGHT, BLOOD_PRESSURE_CUFF, APOB_PARTICLES, SOLUBLE_FIBRE, MUSCLE_PROTEIN, COLON_FIBER, WEEKLY_CARDIO, CHAIR_STAND)
    }
}

@Serializable
@JvmInline
value class LibraryFigurePlace(val value: String) {
    companion object {
        val LEADS = LibraryFigurePlace("leads")
        val AFTER = LibraryFigurePlace("after")
        val KNOWN: kotlin.collections.List<LibraryFigurePlace> = listOf(LEADS, AFTER)
    }
}

@Serializable
@JvmInline
value class LibraryListLayout(val value: String) {
    companion object {
        val STEPS = LibraryListLayout("steps")
        val ROWS = LibraryListLayout("rows")
        val BULLETS = LibraryListLayout("bullets")
        val KNOWN: kotlin.collections.List<LibraryListLayout> = listOf(STEPS, ROWS, BULLETS)
    }
}

@Serializable
data class LibraryReading(
    val sections: kotlin.collections.List<LibraryReadingSection>,
    val foldSources: Boolean? = null
)

@Serializable
data class LibraryReadingItem(
    val label: String? = null,
    val text: String,
    val whole: String? = null
)

@Serializable
@JsonClassDiscriminator("kind")
sealed interface LibraryReadingPiece {

    @Serializable
    @SerialName("prose")
    data class Prose(
        val runs: kotlin.collections.List<String>
    ) : LibraryReadingPiece

    @Serializable
    @SerialName("list")
    data class List(
        val lead: String? = null,
        val ordered: Boolean,
        val items: kotlin.collections.List<LibraryReadingItem>,
        val layout: LibraryListLayout? = null,
        val labelColumn: Boolean? = null,
        val tiesFigure: Boolean? = null
    ) : LibraryReadingPiece

    @Serializable
    @SerialName("paragraph")
    data class Paragraph(
        val text: String
    ) : LibraryReadingPiece

    @Serializable
    @SerialName("view")
    data class View(
        val label: String,
        val paragraphs: kotlin.collections.List<String>
    ) : LibraryReadingPiece

    @Serializable
    @SerialName("note")
    data class Note(
        val text: String
    ) : LibraryReadingPiece
}

@Serializable
data class LibraryReadingSection(
    val heading: String,
    val pieces: kotlin.collections.List<LibraryReadingPiece>,
    val figure: LibraryFigureKey? = null,
    val figurePlace: LibraryFigurePlace? = null,
    val urgent: Boolean? = null
)
