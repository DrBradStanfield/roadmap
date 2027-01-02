// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.DeserializationStrategy
import java.net.URI
import java.net.URISyntaxException
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.

object EngineUrlSerializer : KSerializer<String> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("EngineUrl", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): String {
        val raw = if (decoder is JsonDecoder) {
            val element = decoder.decodeJsonElement()
            if (element !is JsonPrimitive || !element.isString) throw SerializationException("Expected a URL string")
            element.content
        } else decoder.decodeString()
        if (raw.isEmpty()) throw SerializationException("Expected a non-empty URL")
        try {
            URI(raw)
        } catch (e: URISyntaxException) {
            throw SerializationException("Expected a URL", e)
        }
        return raw
    }

    override fun serialize(encoder: Encoder, value: String) {
        encoder.encodeString(value)
    }
}

@Serializable
data class AlcoholAnswers(
    val unanswered: String,
    val options: kotlin.collections.List<FormOption>
)

@Serializable
data class AlcoholChoice(
    val label: String,
    val answer: String? = null
)

@Serializable
data class AlcoholWords(
    val title: String,
    val message: String,
    val stillDrinks: String,
    val choices: kotlin.collections.List<AlcoholChoice>? = null,
    val dismiss: String? = null
)

@Serializable
data class EgfrRow(
    val value: String,
    val unit: String,
    val day: String,
    val source: String,
    val previous: String? = null,
    val trend: kotlin.collections.List<Double>
)

@Serializable
data class FirstDue(
    val id: String,
    val text: String
)

@Serializable(with = FormFieldSerializer::class)
sealed interface FormField {

    @Serializable
    @SerialName("choice")
    data class Choice(
        val key: String,
        val label: String,
        val options: kotlin.collections.List<FormOption>,
        val value: String
    ) : FormField

    @Serializable
    @SerialName("month")
    data class Month(
        val key: String,
        val label: String,
        val value: String,
        val `when`: String,
        val min: String? = null
    ) : FormField

    @Serializable
    @SerialName("number")
    data class Number(
        val key: String,
        val label: String,
        val hint: String? = null,
        val value: String
    ) : FormField

    @Serializable
    @SerialName("measurement")
    data class Measurement(
        val metric: String,
        val label: String
    ) : FormField

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : FormField
}

/** FormField read by its "kind": a tag this build does not list reads as Unknown. */
object FormFieldSerializer : JsonContentPolymorphicSerializer<FormField>(FormField::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<FormField> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "choice" -> FormField.Choice.serializer()
            "month" -> FormField.Month.serializer()
            "number" -> FormField.Number.serializer()
            "measurement" -> FormField.Measurement.serializer()
            else -> FormField.Unknown.serializer()
        }
}

@Serializable
data class FormGroup(
    val id: String,
    val title: String,
    val notes: kotlin.collections.List<String>,
    val fields: kotlin.collections.List<FormField>
)

@Serializable
data class FormSection(
    val id: String,
    val title: String,
    val intro: String,
    val groups: kotlin.collections.List<FormGroup>
)

@Serializable
data class LatestValue(
    val id: String,
    val value: String,
    val day: String
)

@Serializable(with = LibraryBlockSerializer::class)
sealed interface LibraryBlock {

    @Serializable
    @SerialName("paragraph")
    data class Paragraph(
        val text: String
    ) : LibraryBlock

    @Serializable
    @SerialName("bullets")
    data class Bullets(
        val items: kotlin.collections.List<String>
    ) : LibraryBlock

    @Serializable
    @SerialName("steps")
    data class Steps(
        val items: kotlin.collections.List<String>
    ) : LibraryBlock

    @Serializable
    @SerialName("view")
    data class View(
        val label: String,
        val paragraphs: kotlin.collections.List<String>
    ) : LibraryBlock

    @Serializable
    @SerialName("note")
    data class Note(
        val text: String
    ) : LibraryBlock

    /** A case this build does not list (a later engine added it), by its tag. */
    @Serializable
    data class Unknown(val kind: String) : LibraryBlock
}

/** LibraryBlock read by its "kind": a tag this build does not list reads as Unknown. */
object LibraryBlockSerializer : JsonContentPolymorphicSerializer<LibraryBlock>(LibraryBlock::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<LibraryBlock> =
        when (element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "paragraph" -> LibraryBlock.Paragraph.serializer()
            "bullets" -> LibraryBlock.Bullets.serializer()
            "steps" -> LibraryBlock.Steps.serializer()
            "view" -> LibraryBlock.View.serializer()
            "note" -> LibraryBlock.Note.serializer()
            else -> LibraryBlock.Unknown.serializer()
        }
}

@Serializable
data class LibrarySection(
    val heading: String,
    val blocks: kotlin.collections.List<LibraryBlock>
)

@Serializable
data class LibrarySource(
    val label: String,
    val url: String
)

@Serializable
data class MetricInputRange(
    val min: Double,
    val max: Double,
    val minExclusive: Boolean? = null,
    val above: String? = null,
    val below: String? = null
)

@Serializable
data class MyData(
    val unitSystem: String,
    val lpaUnit: String? = null,
    val eraseEpoch: Long? = null,
    val unreadableNote: String? = null,
    val profile: MyDataProfile,
    val vitals: kotlin.collections.List<MyDataRow>,
    val bloodTests: kotlin.collections.List<MyDataRow>,
    val psa: MyDataRow,
    val labTests: kotlin.collections.List<MyDataRow>? = null,
    val medications: kotlin.collections.List<FormSection>,
    val medicines: kotlin.collections.List<RecordMedicineRow>? = null,
    val egfr: EgfrRow? = null,
    val screeningHistory: kotlin.collections.Map<String, kotlin.collections.List<ScreeningHistoryEntry>>? = null,
    val screeningResults: kotlin.collections.Map<String, kotlin.collections.List<FormOption>>? = null,
    val screeningResultQuestions: kotlin.collections.Map<String, String>? = null,
    val firstDue: FirstDue? = null,
    val testDates: kotlin.collections.Map<String, String>? = null,
    val screenings: kotlin.collections.List<FormSection>,
    val screeningNote: String? = null,
    val supplements: SupplementsView,
    val months: ScreeningMonths,
    val vo2Bands: Vo2MaxBands? = null,
    val inputRanges: kotlin.collections.Map<String, kotlin.collections.Map<String, MetricInputRange>>? = null,
    val documents: ShelfDocuments? = null,
    val alcoholAnswers: AlcoholAnswers? = null,
    val planRows: PhonePlanRows? = null,
    val topicLabels: kotlin.collections.List<TopicLabel>? = null,
    val whtr: MyDataRow? = null
)

@Serializable
data class MyDataProfile(
    val sex: String? = null,
    val birthYear: Long? = null,
    val birthMonth: Long? = null,
    val height: String? = null,
    val heightUnit: String,
    val feetInches: HeightFeetInches? = null,
    val heightText: String? = null,
    val alcohol: String? = null
)

@Serializable
data class MyDataRow(
    val metric: String,
    val label: String,
    val unit: String,
    val latest: LatestValue? = null,
    val trend: kotlin.collections.List<Double>? = null,
    val switchable: Boolean? = null,
    val target: String? = null,
    val previous: String? = null,
    val series: String? = null
)

@Serializable
data class PlacedSuggestions(
    val group: String? = null,
    val suggestions: kotlin.collections.List<Suggestion>
)

@Serializable
data class PlanCard(
    val category: String,
    val priority: String,
    val suggestions: kotlin.collections.List<Suggestion>
)

@Serializable
data class PlanReference(
    val label: String,
    @Serializable(with = EngineUrlSerializer::class) val url: String
)

@Serializable
data class PlanSection(
    val key: String,
    val title: String,
    val cards: kotlin.collections.List<PlanCard>,
    val ownershipLine: String? = null
)

@Serializable
data class QuestionCard(
    val id: String,
    val label: String,
    val lead: String,
    val intro: String? = null,
    val suggestionId: String? = null,
    val sections: kotlin.collections.List<LibrarySection>,
    val sources: kotlin.collections.List<LibrarySource>,
    val foldSources: Boolean? = null
)

@Serializable
data class QuestionCards(
    val cards: kotlin.collections.List<QuestionCard>,
    val topics: kotlin.collections.Map<String, QuestionPlacement>
)

@Serializable
data class QuestionPlacement(
    val underRows: kotlin.collections.List<String>,
    val amongCards: kotlin.collections.List<String>,
    val cardsAbove: Long,
    val last: kotlin.collections.List<String>
)

@Serializable
data class RecordMedicineChoice(
    val value: String,
    val label: String,
    val doses: kotlin.collections.List<Double>
)

@Serializable
data class RecordMedicineRow(
    val key: String,
    val topic: String,
    val label: String,
    val status: String? = null,
    val summary: String? = null,
    val drug: String? = null,
    val dose: Double? = null,
    val doseUnit: String? = null,
    val choices: kotlin.collections.List<RecordMedicineChoice>,
    val typedDose: Boolean
)

@Serializable
data class ScreenAnswer(
    val myData: MyData,
    val plan: ScreenPlan,
    val movedRecord: String? = null,
    val erase: String? = null,
    val layout: HealthLayout? = null
)

@Serializable
data class ScreeningHistoryEntry(
    val id: String? = null,
    val method: String,
    val methodLabel: String,
    val date: String,
    val dateLabel: String,
    val result: String? = null,
    val resultLabel: String? = null,
    val derived: Boolean,
    val current: Boolean? = null
)

@Serializable
data class ScreeningMonths(
    val past: kotlin.collections.List<String>,
    val future: kotlin.collections.List<String>
)

@Serializable
data class ScreeningView(
    val screening: String,
    val label: String,
    val paragraphs: kotlin.collections.List<String>
)

@Serializable
data class ScreenPlan(
    val sections: kotlin.collections.List<PlanSection>? = null,
    val tiles: kotlin.collections.List<StatTile>? = null,
    val error: String? = null,
    val planError: Boolean? = null,
    val usProducts: kotlin.collections.List<PlanSection>? = null,
    val topics: TopicLayout? = null,
    val screeningViews: kotlin.collections.List<ScreeningView>? = null,
    val questions: QuestionCards? = null
)

@Serializable
data class StatTile(
    val key: String,
    val label: String,
    val value: String,
    val unit: String,
    val status: TileStatus? = null,
    val about: String
)

@Serializable
data class Suggestion(
    val id: String,
    val category: String,
    val priority: String,
    val title: String,
    val description: String,
    @Serializable(with = EngineUrlSerializer::class) val link: String? = null,
    val reason: String? = null,
    val guidelines: kotlin.collections.List<String>? = null,
    val references: kotlin.collections.List<PlanReference>? = null,
    val ingredients: kotlin.collections.List<String>? = null,
    val usProduct: USProduct? = null,
    val alcoholQuestion: AlcoholWords? = null,
    val authority: String? = null,
    val plain: Boolean? = null,
    val figure: CardFigure? = null
)

@Serializable
data class SupplementChoice(
    val key: String,
    val name: String,
    val featured: Boolean,
    val dose: Double? = null,
    val unit: String? = null
)

@Serializable
data class SupplementEntry(
    val key: String,
    val name: String,
    val dose: Double? = null,
    val unit: String? = null,
    val startedDay: String,
    val stoppedDay: String? = null
)

@Serializable
data class SupplementInsideRow(
    val title: String,
    val card: Suggestion? = null,
    val note: String? = null,
    val sources: kotlin.collections.List<PlanReference>? = null
)

@Serializable
data class SupplementLayout(
    val order: kotlin.collections.List<String>,
    val taking: String,
    val cards: String,
    val add: String
)

@Serializable
data class SupplementList(
    val words: SupplementListWords,
    val rows: kotlin.collections.List<SupplementListRow>,
    val group: SupplementListGroup? = null,
    val others: kotlin.collections.List<String>,
    val lines: kotlin.collections.List<String>,
    val fdaLine: String? = null
)

@Serializable
data class SupplementListGroup(
    val title: String,
    val rows: kotlin.collections.List<SupplementListRow>
)

@Serializable
data class SupplementListRow(
    val key: String,
    val name: String,
    val title: String,
    val line: String? = null,
    val card: Suggestion? = null,
    val dose: Boolean,
    val product: SupplementProductCard? = null,
    val ticked: Boolean,
    val savedName: String? = null,
    val savedKey: String? = null,
    val confirmInCard: Boolean? = null,
    val stoppedKey: String? = null
)

@Serializable
data class SupplementListWords(
    val inside: String,
    val whichOne: String,
    val placeholder: String,
    val confirm: String? = null
)

@Serializable
data class SupplementPoint(
    val text: String,
    val sources: kotlin.collections.List<PlanReference>
)

@Serializable
data class SupplementProductCard(
    val product: String,
    val headline: String? = null,
    val subline: String? = null,
    val points: kotlin.collections.List<SupplementPoint>,
    val lines: kotlin.collections.List<String>,
    val link: PlanReference? = null,
    val inside: kotlin.collections.List<SupplementInsideRow>,
    val image: String? = null,
    val safety: kotlin.collections.List<String>? = null
)

@Serializable
data class SupplementsView(
    val active: kotlin.collections.List<SupplementEntry>,
    val stopped: kotlin.collections.List<SupplementEntry>,
    val choices: kotlin.collections.List<SupplementChoice>,
    val units: kotlin.collections.List<String>,
    val takenNames: kotlin.collections.List<String>? = null,
    val layout: SupplementLayout? = null,
    val list: SupplementList? = null
)

@Serializable
data class TileStatus(
    val label: String
)

@Serializable
data class TopicLayout(
    val sections: kotlin.collections.List<TopicSection>,
    val screenings: kotlin.collections.List<PlacedSuggestions>
)

@Serializable
data class TopicSection(
    val topic: String,
    val cards: kotlin.collections.List<PlanCard>,
    val ownershipLine: String? = null
)

@Serializable
data class USProduct(
    val name: String,
    val line: String,
    @Serializable(with = EngineUrlSerializer::class) val url: String
)

@Serializable
data class Vo2MaxBand(
    val band: String,
    val label: String,
    val from: Double? = null,
    val below: Double? = null
)

@Serializable
data class Vo2MaxBands(
    val sex: String,
    val fromAge: Long,
    val toAge: Long,
    val bands: kotlin.collections.List<Vo2MaxBand>,
    val note: String
)
