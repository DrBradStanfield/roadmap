// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// `npx tsx ios/scripts/gen-contract.ts` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.

@file:OptIn(ExperimentalSerializationApi::class)

package com.drstanfield.healthroadmap.bridge

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.KSerializer
import kotlinx.serialization.KeepGeneratedSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.


@Serializable
data class AlcoholAnswers(
    val unanswered: String,
    val options: List<FormOption>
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
    val choices: List<AlcoholChoice>? = null,
    val dismiss: String? = null
)

@Serializable
data class EgfrRow(
    val value: String,
    val unit: String,
    val day: String,
    val source: String,
    val previous: String? = null,
    val trend: List<Double>
)

@Serializable(with = FormFieldSerializer::class)
sealed interface FormField {

    @Serializable
    @SerialName("choice")
    data class Choice(
        val key: String,
        val label: String,
        val options: List<FormOption>,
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
    val notes: List<String>,
    val fields: List<FormField>
)

@Serializable
data class FormOption(
    val value: String,
    val label: String,
    val disabled: Boolean? = null
)

@Serializable
data class FormSection(
    val id: String,
    val title: String,
    val intro: String,
    val groups: List<FormGroup>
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
        val items: List<String>
    ) : LibraryBlock

    @Serializable
    @SerialName("steps")
    data class Steps(
        val items: List<String>
    ) : LibraryBlock

    @Serializable
    @SerialName("view")
    data class View(
        val label: String,
        val paragraphs: List<String>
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
    val blocks: List<LibraryBlock>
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
    val vitals: List<MyDataRow>,
    val bloodTests: List<MyDataRow>,
    val psa: MyDataRow,
    val labTests: List<MyDataRow>? = null,
    val medications: List<FormSection>,
    val medicines: List<RecordMedicineRow>? = null,
    val egfr: EgfrRow? = null,
    val screeningHistory: Map<String, List<ScreeningHistoryEntry>>? = null,
    val screeningResults: Map<String, List<FormOption>>? = null,
    val screeningResultQuestions: Map<String, String>? = null,
    val screenings: List<FormSection>,
    val screeningNote: String? = null,
    val supplements: SupplementsView,
    val months: ScreeningMonths,
    val vo2Bands: Vo2MaxBands? = null,
    val inputRanges: Map<String, Map<String, MetricInputRange>>? = null,
    val documents: ShelfDocuments? = null,
    val alcoholAnswers: AlcoholAnswers? = null,
    val planRows: PhonePlanRows? = null,
    val topicLabels: List<TopicLabel>? = null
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
    val trend: List<Double>? = null,
    val switchable: Boolean? = null,
    val target: String? = null,
    val previous: String? = null,
    val series: String? = null
)

@Serializable
data class PhonePlanRows(
    val weightTarget: String? = null,
    val cholesterol: List<String>,
    val nonHdlOpens: String? = null,
    val egfrOpens: String? = null,
    val egfrHides: String? = null,
    val egfrOnPage: String? = null,
    val tilePages: Map<String, List<String>>,
    val listsPsa: Boolean? = null,
    val offersPsa: Boolean? = null
)

@Serializable
data class PlacedSuggestions(
    val group: String? = null,
    val suggestions: List<Suggestion>
)

@Serializable
data class PlanCard(
    val category: String,
    val priority: String,
    val suggestions: List<Suggestion>
)

@Serializable
data class PlanReference(
    val label: String,
    val url: String
)

@Serializable
data class PlanSection(
    val key: String,
    val title: String,
    val cards: List<PlanCard>,
    val ownershipLine: String? = null
)

@Serializable
data class QuestionCard(
    val id: String,
    val label: String,
    val lead: String,
    val intro: String? = null,
    val suggestionId: String? = null,
    val sections: List<LibrarySection>,
    val sources: List<LibrarySource>,
    val foldSources: Boolean? = null
)

@Serializable
data class QuestionCards(
    val cards: List<QuestionCard>,
    val topics: Map<String, QuestionPlacement>
)

@Serializable
data class QuestionPlacement(
    val underRows: List<String>,
    val amongCards: List<String>,
    val cardsAbove: Long,
    val last: List<String>
)

@Serializable
data class RecordMedicineChoice(
    val value: String,
    val label: String,
    val doses: List<Double>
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
    val choices: List<RecordMedicineChoice>,
    val typedDose: Boolean
)

@Serializable
data class ScreenAnswer(
    val myData: MyData,
    val plan: ScreenPlan,
    val movedRecord: String? = null,
    val erase: String? = null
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
    val past: List<String>,
    val future: List<String>
)

@Serializable
data class ScreeningView(
    val screening: String,
    val label: String,
    val paragraphs: List<String>
)

@Serializable(with = ScreenPlanLenientSerializer::class)
@KeepGeneratedSerializer
data class ScreenPlan(
    val sections: List<PlanSection>? = null,
    val tiles: List<StatTile>? = null,
    val error: String? = null,
    val planError: Boolean? = null,
    val usProducts: List<PlanSection>? = null,
    val topics: TopicLayout? = null,
    val screeningViews: List<ScreeningView>? = null,
    val questions: QuestionCards? = null
)

internal object ScreenPlanLenientSerializer : KSerializer<ScreenPlan> {
    private val generated = ScreenPlan.generatedSerializer()
    override val descriptor: SerialDescriptor = generated.descriptor
    override fun serialize(encoder: Encoder, value: ScreenPlan) = generated.serialize(encoder, value)
    override fun deserialize(decoder: Decoder): ScreenPlan {
        val json = decoder as? JsonDecoder ?: return generated.deserialize(decoder)
        val element = json.decodeJsonElement()
        val obj = element as? JsonObject ?: return json.json.decodeFromJsonElement(generated, element)
        val fields = obj.toMutableMap()
        fields.remove("usProducts")
        if (runCatching { json.json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(StatTile.serializer()), obj["tiles"] ?: JsonNull) }.isFailure) {
            fields["tiles"] = JsonArray(emptyList())
        }
        val planError = obj["planError"] as? JsonPrimitive
        fields["planError"] = JsonPrimitive(planError != null && !planError.isString && planError.booleanOrNull == true)
        if ("topics" in obj && runCatching { json.json.decodeFromJsonElement(TopicLayout.serializer(), obj.getValue("topics")) }.isFailure) fields.remove("topics")
        if (runCatching { json.json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(ScreeningView.serializer()), obj["screeningViews"] ?: JsonNull) }.isFailure) {
            fields["screeningViews"] = JsonArray(emptyList())
        }
        if ("questions" in obj && runCatching { json.json.decodeFromJsonElement(QuestionCards.serializer(), obj.getValue("questions")) }.isFailure) fields.remove("questions")
        val sections = runCatching {
            val value = obj["sections"]
            if (value != null && value !is JsonNull) json.json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(PlanSection.serializer()), value)
        }
        val error = runCatching {
            val value = obj["error"]
            if (value != null && value !is JsonNull) json.json.decodeFromJsonElement(String.serializer(), value)
        }
        if (sections.isFailure || error.isFailure) {
            fields.remove("sections")
            val cause = sections.exceptionOrNull() ?: error.exceptionOrNull()
            fields["error"] = JsonPrimitive("the cards could not be read: " + (cause?.message ?: cause.toString()))
        }
        return json.json.decodeFromJsonElement(generated, JsonObject(fields))
    }
}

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
    val link: String? = null,
    val reason: String? = null,
    val guidelines: List<String>? = null,
    val references: List<PlanReference>? = null,
    val ingredients: List<String>? = null,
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
    val note: String? = null
)

@Serializable
data class SupplementLayout(
    val order: List<String>,
    val taking: String,
    val cards: String,
    val add: String
)

@Serializable
data class SupplementList(
    val words: SupplementListWords,
    val rows: List<SupplementListRow>,
    val group: SupplementListGroup? = null,
    val others: List<String>,
    val lines: List<String>,
    val fdaLine: String? = null
)

@Serializable
data class SupplementListGroup(
    val title: String,
    val rows: List<SupplementListRow>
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
    val confirmInCard: Boolean? = null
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
    val sources: List<PlanReference>
)

@Serializable
data class SupplementProductCard(
    val product: String,
    val headline: String? = null,
    val subline: String? = null,
    val points: List<SupplementPoint>,
    val lines: List<String>,
    val link: PlanReference? = null,
    val inside: List<SupplementInsideRow>,
    val image: String? = null,
    val safety: List<String>? = null
)

@Serializable
data class SupplementsView(
    val active: List<SupplementEntry>,
    val stopped: List<SupplementEntry>,
    val choices: List<SupplementChoice>,
    val units: List<String>,
    val takenNames: List<String>? = null,
    val layout: SupplementLayout? = null,
    val list: SupplementList? = null
)

@Serializable
data class TileStatus(
    val label: String
)

@Serializable
data class TopicLayout(
    val sections: List<TopicSection>,
    val screenings: List<PlacedSuggestions>
)

@Serializable
data class TopicSection(
    val topic: String,
    val cards: List<PlanCard>,
    val ownershipLine: String? = null
)

@Serializable
data class USProduct(
    val name: String,
    val line: String,
    val url: String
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
    val bands: List<Vo2MaxBand>,
    val note: String
)
