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
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement

// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.

object EngineBridge {
    /** The native bridge: the first 16 hex digits of the SHA-256 of ios/engine/bridge-contract.json. */
    const val BRIDGE = "7f19eeb6cad4bb11"
    /** The first 16 hex digits of the SHA-256 of ios/engine/contract.schema.json. */
    const val CONTRACT_HASH = "1ec02a916e27cd7f"
    /** Every door the engine must have (the contract's doors). */
    val DOORS: kotlin.collections.List<String> = listOf(
        "aboutPageFor", "applyEditJson", "chatContextJson", "chatDeleteJson", "chatEditsJson", "chatListJson",
        "chatMessagesJson", "chatRecordExchangeJson", "cloudClose", "cloudEdit", "cloudErase", "cloudFlush",
        "cloudHidden", "cloudOpen", "cloudRefresh", "cloudVisible", "convertJson", "documentSave",
        "erasePhoneJson", "fileNamesJson", "healthWritesJson", "historyJson", "libraryIndexJson", "libraryPageJson",
        "mergeJson", "newRecordJson", "numberJson", "planJson", "remindersJson", "screenJson",
        "sectionsJson", "settledJson"
    )
    /** The natives the host supplies to the engine. */
    val NATIVES: kotlin.collections.List<String> = listOf(
        "http", "cancelHttp", "setTimer", "clearTimer", "utf8Encode", "utf8Decode",
        "accessToken", "phoneRead", "phoneWrite", "phoneRemove", "pending", "notify"
    )
    /** The events the engine sends the host. */
    val EVENTS: kotlin.collections.List<String> = listOf(
        "changed", "failed", "saved", "saving", "synced"
    )
    /** The values the engine publishes (its version, the record schema it writes). */
    val VALUES: kotlin.collections.List<String> = listOf(
        "engineVersion", "schemaVersion"
    )
}

@Serializable
data class ChatMedicationRow(
    val medicationKey: String,
    val drugName: String,
    val doseValue: Double? = null,
    val doseUnit: String? = null
)

@Serializable
@JvmInline
value class CloudReason(val value: String) {
    companion object {
        val SIGN_IN = CloudReason("sign-in")
        val TOO_NEW = CloudReason("too-new")
        val STORAGE_FULL = CloudReason("storage-full")
        val UNREACHABLE = CloudReason("unreachable")
        val NOT_OPEN = CloudReason("not-open")
        val NO_ORIGINAL = CloudReason("no-original")
        val DIFFERENT_RECORD = CloudReason("different-record")
        val KNOWN: kotlin.collections.List<CloudReason> = listOf(SIGN_IN, TOO_NEW, STORAGE_FULL, UNREACHABLE, NOT_OPEN, NO_ORIGINAL, DIFFERENT_RECORD)
    }
}

@Serializable
data class EditOutcome(
    val ok: Boolean,
    val record: String? = null,
    val erase: String? = null,
    val healthRecords: HealthRecordCounts? = null
)

@Serializable
@JsonClassDiscriminator("kind")
sealed interface EngineEdit {

    @Serializable
    @SerialName("profile")
    data class Profile(
        val sex: String? = null,
        val birthYear: Double? = null,
        val birthMonth: Double? = null,
        val height: Double? = null,
        val heightFeet: Double? = null,
        val heightInches: Double? = null
    ) : EngineEdit

    @Serializable
    @SerialName("bloodPressure")
    data class BloodPressure(
        val systolic: Double,
        val diastolic: Double,
        val day: String,
        val replace: Boolean? = null,
        val seenIds: kotlin.collections.List<String>? = null
    ) : EngineEdit

    @Serializable
    @SerialName("units")
    data class Units(
        val unitSystem: String
    ) : EngineEdit

    @Serializable
    @SerialName("alcohol")
    data class Alcohol(
        val alcohol: String?
    ) : EngineEdit

    @Serializable
    @SerialName("lpaUnit")
    data class LpaUnit(
        val unit: String
    ) : EngineEdit

    @Serializable
    @SerialName("add")
    data class Add(
        val metric: String,
        val value: Double,
        val day: String? = null
    ) : EngineEdit

    @Serializable
    @SerialName("correct")
    data class Correct(
        val id: String,
        val value: Double
    ) : EngineEdit

    @Serializable
    @SerialName("medication")
    data class Medication(
        val medicationKey: String,
        val drugName: String,
        val doseValue: Double? = null,
        val doseUnit: String? = null
    ) : EngineEdit

    @Serializable
    @SerialName("supplement")
    data class Supplement(
        val supplementKey: String,
        val supplementName: String,
        val doseValue: Double? = null,
        val doseUnit: String? = null,
        val status: String,
        val startedAt: String? = null
    ) : EngineEdit

    @Serializable
    @SerialName("appleHealth")
    data class AppleHealth(
        val samples: kotlin.collections.List<HealthSample>
    ) : EngineEdit

    @Serializable
    @SerialName("healthRecords")
    data class HealthRecords(
        val records: kotlin.collections.List<HealthRecord>
    ) : EngineEdit

    @Serializable
    @SerialName("medicationField")
    data class MedicationField(
        val field: String,
        val value: String
    ) : EngineEdit

    @Serializable
    @SerialName("medicine")
    data class Medicine(
        val key: String,
        val status: String,
        val drug: String?,
        val dose: Double?
    ) : EngineEdit

    @Serializable
    @SerialName("screening")
    data class Screening(
        val key: String,
        val value: String,
        val seen: ScreeningSeen? = null
    ) : EngineEdit

    @Serializable
    @SerialName("customSupplement")
    data class CustomSupplement(
        val name: String
    ) : EngineEdit

    @Serializable
    @SerialName("screeningTest")
    data class ScreeningTest(
        val screening: String,
        val method: String,
        val date: String,
        val result: String?
    ) : EngineEdit

    @Serializable
    @SerialName("screeningTestCorrect")
    data class ScreeningTestCorrect(
        val id: String?,
        val screening: String,
        val method: String,
        val date: String,
        val result: String?
    ) : EngineEdit

    @Serializable
    @SerialName("screeningTestRetract")
    data class ScreeningTestRetract(
        val screening: String,
        val id: String?
    ) : EngineEdit

    @Serializable
    @SerialName("labAdd")
    data class LabAdd(
        val series: String,
        val value: Double,
        val day: String? = null,
        val unit: String? = null
    ) : EngineEdit

    @Serializable
    @SerialName("labAddName")
    data class LabAddName(
        val name: String,
        val value: Double,
        val unit: String,
        val day: String? = null
    ) : EngineEdit

    @Serializable
    @SerialName("chatEdits")
    data class ChatEdits(
        val part: String,
        val edits: JsonElement,
        val today: String,
        val seen: JsonElement? = null
    ) : EngineEdit

    @Serializable
    @SerialName("chatUndo")
    data class ChatUndo(
        val medications: kotlin.collections.List<ChatMedicationRow>,
        val written: kotlin.collections.List<ChatMedicationRow>? = null
    ) : EngineEdit
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface EngineFailure {

    @Serializable
    @SerialName("refused")
    data class Refused(
        @EncodeDefault val ok: Boolean = false,
        val reason: RefusalReason,
        val message: String,
        val existingId: String? = null
    ) : EngineFailure

    @Serializable
    @SerialName("cloud")
    data class Cloud(
        @EncodeDefault val ok: Boolean = false,
        val reason: CloudReason,
        val message: String,
        val switchMessage: String? = null
    ) : EngineFailure

    @Serializable
    @SerialName("failed")
    data class Failed(
        @EncodeDefault val ok: Boolean = false,
        val reason: FailedReason,
        val message: String
    ) : EngineFailure
}

@Serializable
@JvmInline
value class FailedReason(val value: String) {
    companion object {
        val ENGINE_ERROR = FailedReason("engine-error")
        val INVALID_RECORD = FailedReason("invalid-record")
        val KNOWN: kotlin.collections.List<FailedReason> = listOf(ENGINE_ERROR, INVALID_RECORD)
    }
}

@Serializable
data class HealthRecord(
    val sourceId: String,
    val resourceType: String,
    val fhirVersion: String,
    val json: String
)

@Serializable
data class HealthRecordCounts(
    val added: Long,
    val corrected: Long,
    val withdrawn: Long,
    val alreadyInRecord: Long,
    val notRead: Long,
    val undated: Long? = null,
    val held: Boolean? = null,
    val lines: kotlin.collections.List<String>? = null
)

@Serializable
data class HealthSample(
    val externalId: String,
    val metricType: String,
    val value: Double,
    val measuredAt: String,
    val pairId: String? = null
)

@Serializable
data class HeightFeetInches(
    val feet: Long,
    val inches: Long
)

@Serializable
@JvmInline
value class RefusalReason(val value: String) {
    companion object {
        val INVALID_EDIT = RefusalReason("invalid-edit")
        val INVALID_VALUE = RefusalReason("invalid-value")
        val OUT_OF_RANGE = RefusalReason("out-of-range")
        val SLOT_OCCUPIED = RefusalReason("slot-occupied")
        val RECORD_CHANGED = RefusalReason("record-changed")
        val CHAT_REFUSED = RefusalReason("chat-refused")
        val UNITS_CHANGED = RefusalReason("units-changed")
        val NOT_OPEN = RefusalReason("not-open")
        val ERASED = RefusalReason("erased")
        val PHONE_WRITE = RefusalReason("phone-write")
        val NOT_FOUND = RefusalReason("not-found")
        val INVALID_DATE = RefusalReason("invalid-date")
        val CORE_NAME = RefusalReason("core-name")
        val UNKNOWN_METRIC = RefusalReason("unknown-metric")
        val CORE_METRIC = RefusalReason("core-metric")
        val UNKNOWN_UNIT = RefusalReason("unknown-unit")
        val FUTURE_DATE = RefusalReason("future-date")
        val NOT_ACTIVE = RefusalReason("not-active")
        val VALUE_CHANGED = RefusalReason("value-changed")
        val INVALID_PLATFORM = RefusalReason("invalid-platform")
        val INVALID_STATE = RefusalReason("invalid-state")
        val INVALID_EVENT = RefusalReason("invalid-event")
        val INVALID_RECORD = RefusalReason("invalid-record")
        val RECORD_TOO_NEW = RefusalReason("record-too-new")
        val ENGINE_ERROR = RefusalReason("engine-error")
        val INVALID_ORIGINALS = RefusalReason("invalid-originals")
        val NOT_SAVING = RefusalReason("not-saving")
        val NOT_READY = RefusalReason("not-ready")
        val KNOWN: kotlin.collections.List<RefusalReason> = listOf(INVALID_EDIT, INVALID_VALUE, OUT_OF_RANGE, SLOT_OCCUPIED, RECORD_CHANGED, CHAT_REFUSED, UNITS_CHANGED, NOT_OPEN, ERASED, PHONE_WRITE, NOT_FOUND, INVALID_DATE, CORE_NAME, UNKNOWN_METRIC, CORE_METRIC, UNKNOWN_UNIT, FUTURE_DATE, NOT_ACTIVE, VALUE_CHANGED, INVALID_PLATFORM, INVALID_STATE, INVALID_EVENT, INVALID_RECORD, RECORD_TOO_NEW, ENGINE_ERROR, INVALID_ORIGINALS, NOT_SAVING, NOT_READY)
    }
}

@Serializable
data class ScreeningSeen(
    val method: String,
    val date: String,
    val result: String
)

@Serializable
data class UnitConversion(
    val value: Double,
    val text: String,
    val feetInches: HeightFeetInches?
)

// Read as Swift's JSONDecoder does: a quoted number is not an int, and an int is any integral
// number that fits (3.0 and 1e2 read, 3.5 does not).
internal fun strictLong(value: JsonPrimitive): Long? {
    if (value.isString || value is JsonNull) return null
    return value.content.toLongOrNull()
        ?: runCatching { value.content.toBigDecimalOrNull()?.longValueExact() }.getOrNull()
}

internal object StrictLongSerializer : KSerializer<Long> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("StrictLong", PrimitiveKind.LONG)
    override fun serialize(encoder: Encoder, value: Long) = encoder.encodeLong(value)
    override fun deserialize(decoder: Decoder): Long {
        val json = decoder as? JsonDecoder ?: return decoder.decodeLong()
        val value = json.decodeJsonElement() as? JsonPrimitive
        return value?.let(::strictLong) ?: throw SerializationException("Expected a JSON integer, got $value")
    }
}

internal object StrictDoubleSerializer : KSerializer<Double> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("StrictDouble", PrimitiveKind.DOUBLE)
    override fun serialize(encoder: Encoder, value: Double) = encoder.encodeDouble(value)
    override fun deserialize(decoder: Decoder): Double {
        val json = decoder as? JsonDecoder ?: return decoder.decodeDouble()
        val value = json.decodeJsonElement() as? JsonPrimitive
        val number = if (value == null || value.isString || value is JsonNull) null else value.content.toDoubleOrNull()
        return number?.takeIf { it.isFinite() } ?: throw SerializationException("Expected a JSON number, got $value")
    }
}

internal object StrictBooleanSerializer : KSerializer<Boolean> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("StrictBoolean", PrimitiveKind.BOOLEAN)
    override fun serialize(encoder: Encoder, value: Boolean) = encoder.encodeBoolean(value)
    override fun deserialize(decoder: Decoder): Boolean {
        val json = decoder as? JsonDecoder ?: return decoder.decodeBoolean()
        val value = json.decodeJsonElement() as? JsonPrimitive
        return (if (value == null || value.isString) null else value.content.toBooleanStrictOrNull())
            ?: throw SerializationException("Expected a JSON boolean, got $value")
    }
}
