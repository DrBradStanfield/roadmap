package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.BloodTestSearch
import com.drstanfield.healthroadmap.bridge.BpAdvance
import com.drstanfield.healthroadmap.bridge.ChatEditsPreview
import com.drstanfield.healthroadmap.bridge.CloudEraseAnswer
import com.drstanfield.healthroadmap.bridge.CloudRecordView
import com.drstanfield.healthroadmap.bridge.CloudStep
import com.drstanfield.healthroadmap.bridge.CloudStepEffect
import com.drstanfield.healthroadmap.bridge.EditOutcome
import com.drstanfield.healthroadmap.bridge.EngineDoor
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.LibraryFigureArt
import com.drstanfield.healthroadmap.bridge.LibraryLink
import com.drstanfield.healthroadmap.bridge.LibraryPage
import com.drstanfield.healthroadmap.bridge.LibraryReading
import com.drstanfield.healthroadmap.bridge.MedicineSheetSave
import com.drstanfield.healthroadmap.bridge.MetricHistory
import com.drstanfield.healthroadmap.bridge.MoveTestAnswer
import com.drstanfield.healthroadmap.bridge.OnboardingAnswerResult
import com.drstanfield.healthroadmap.bridge.OnboardingPlanAnswer
import com.drstanfield.healthroadmap.bridge.OtherUnitOffer
import com.drstanfield.healthroadmap.bridge.PhoneReminders
import com.drstanfield.healthroadmap.bridge.RemoveValueAnswer
import com.drstanfield.healthroadmap.bridge.ScreenAnswer
import com.drstanfield.healthroadmap.bridge.SupplementDoseSave
import com.drstanfield.healthroadmap.bridge.SupplementSearch
import com.drstanfield.healthroadmap.bridge.TypedEntryResult
import com.drstanfield.healthroadmap.bridge.UploadEffect
import com.drstanfield.healthroadmap.bridge.UploadSavePlan
import com.drstanfield.healthroadmap.bridge.UploadSaveResult
import com.drstanfield.healthroadmap.bridge.UploadUsage
import com.drstanfield.healthroadmap.bridge.UploadVerdicts
import com.drstanfield.healthroadmap.bridge.UploadView
import com.drstanfield.healthroadmap.bridge.UploadViewFileLine
import com.drstanfield.healthroadmap.bridge.UploadViewSection
import com.drstanfield.healthroadmap.bridge.UnitConversion
import com.drstanfield.healthroadmap.chat.UploadFile
import com.drstanfield.healthroadmap.record.OpenRecord
import com.drstanfield.healthroadmap.record.Seen
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class EngineClient(host: EngineHost, private val deviceId: String) {
    @Volatile private var host = host

    internal fun replace(next: EngineHost) {
        lastEditOrder = 0L
        host = next
    }
    internal suspend fun documentOriginal(id: String) = host.call(EngineDoor.DOCUMENT_ORIGINAL, listOf(id))

    internal suspend fun uploadRules() = text(EngineDoor.UPLOAD_VERDICTS_JSON, "{}")

    internal suspend fun uploadVerdicts(request: String) =
        optional(EngineDoor.UPLOAD_VERDICTS_JSON, listOf(request), UploadVerdicts.serializer())

    internal suspend fun uploadStart(): String? = text(EngineDoor.UPLOAD_START_JSON, "phone")

    @Serializable
    internal class Step(val state: String, val effects: List<UploadEffect>, val answered: List<String>)

    internal suspend fun uploadStep(state: String, event: String, record: String) =
        host.call(EngineDoor.UPLOAD_STEP_JSON, listOf(state, event, record, deviceId, true, true, "split")).read(Step.serializer())

    private fun review(state: String, record: OpenRecord, now: Instant) =
        listOf(state, record.text, now.wire(), record.session != null, deviceId, true, true)

    private val uploadReader = Json { ignoreUnknownKeys = true }

    internal suspend fun uploadView(state: String, record: OpenRecord, now: Instant): UploadView? {
        val raw = optional(EngineDoor.UPLOAD_VIEW_JSON, review(state, record, now), JsonObject.serializer()) ?: return null
        val view = uploadReader.decodeFromJsonElement<UploadView>(raw)
        if (view.done != null) return view
        // The generated file row omits notFullyRead. Surface refusals outside the collapsed Files list.
        val rows = raw.getValue("files").jsonObject.getValue("rows").jsonArray
        val shown = view.notices.mapTo(mutableSetOf()) { it.fileId }
        view.sections.filterIsInstance<UploadViewSection.Failed>().forEach { section ->
            section.rows.mapTo(shown) { it.fileId }
        }
        val notices = view.files.rows.mapIndexedNotNull { index, row ->
            val partial = rows[index].jsonObject["notFullyRead"]?.jsonPrimitive?.booleanOrNull
            if (partial == true && row.fileId !in shown) UploadViewFileLine(row.fileId, row.name, row.status) else null
        }
        return view.copy(notices = view.notices + notices)
    }

    internal suspend fun uploadSavePlan(state: String, record: OpenRecord, now: Instant) =
        optional(EngineDoor.UPLOAD_SAVE_PLAN_JSON, review(state, record, now), UploadSavePlan.serializer())

    internal suspend fun uploadUsage(state: String) = optional(EngineDoor.UPLOAD_USAGE_JSON, listOf(state), UploadUsage.serializer())

    internal suspend fun uploadSave(state: String, record: OpenRecord, originals: Map<String, UploadFile> = emptyMap()): EngineResult<UploadSaveResult> {
        val cloud = record.session != null
        val text = if (cloud) "" else record.text
        val erase = if (cloud) record.seen.erase.also { require(it.isNotEmpty()) } else ""
        val types = Json.encodeToString(originals.mapValues { it.value.type })
        val args = listOf(state, text, erase, Instant.now().wire(), deviceId, types, null, true, true)
        val answer = host.call(EngineDoor.UPLOAD_SAVE_JSON, args) { id ->
            runCatching { originals[id]?.bytes()?.use { it.readBytes() } }.getOrNull()
        }
        val saved = answer.read(UploadSaveResult.serializer())
        if (cloud && saved.valueOrNull()?.record != null) lastEditOrder = (answer.valueOrNull() as DoorAnswer.Text).order
        return saved
    }

    suspend fun reminders(record: String, now: Instant): EngineResult<PhoneReminders> =
        host.call(EngineDoor.REMINDERS_JSON, listOf(record, now.wire(), deviceId)).read(PhoneReminders.serializer())

    /** Asked with My health's layout. */
    suspend fun screen(record: String, now: Instant, choices: Map<String, String> = emptyMap(), market: String? = null): EngineResult<ScreenAnswer> =
        host.call(
            EngineDoor.SCREEN_JSON,
            listOf(record, now.wire(), deviceId, Json.encodeToString(choices), market == US, market.orEmpty(), true),
        ).read(ScreenAnswer.serializer())

    /** The answer keeps `record`'s own bytes when the edit changes nothing. */
    suspend fun edit(record: String, edit: EngineEdit, seen: Seen, now: Instant, epoch: Long = seen.epoch): EngineResult<EditOutcome> =
        host.call(
            EngineDoor.PHONE_EDIT,
            listOf(
                record, Json.encodeToString(EngineEdit.serializer(), edit), epoch, seen.units, seen.lpaUnit,
                now.wire(), deviceId, Json.encodeToString(seen.choices),
            ),
        ).read(EditOutcome.serializer())

    internal suspend fun cloudOpen(provider: String, open: CloudStepEffect.Open, joinRule: String) =
        host.call(
            EngineDoor.CLOUD_OPEN,
            listOf(provider, deviceId, open.firstConnect, open.mergePhone, true, joinRule),
        ).read(CloudRecordView.serializer())

    // A refresh can queue its drawing while the store is still preparing a later edit.
    internal val entryOrder get() = host.entryOrder
    internal var lastEditOrder = 0L
        private set

    internal suspend fun cloudEdit(edit: EngineEdit, seen: Seen): EngineResult<EditOutcome> {
        val args = listOf(Json.encodeToString(EngineEdit.serializer(), edit), seen.erase, seen.units, Instant.now().wire(), Json.encodeToString(seen.choices), seen.lpaUnit)
        val answer = host.call(EngineDoor.CLOUD_EDIT, args)
        val made = answer.read(EditOutcome.serializer())
        if (made.valueOrNull()?.record != null) lastEditOrder = (answer.valueOrNull() as DoorAnswer.Text).order
        return made
    }

    internal suspend fun cloudErase(history: String?): CloudEraseAnswer? {
        val answer = host.call(EngineDoor.CLOUD_ERASE, listOf(history, Instant.now().wire(), true))
        val result = answer.read(CloudEraseAnswer.serializer()).valueOrNull()
        if (result?.erased == true) lastEditOrder = (answer.valueOrNull() as DoorAnswer.Text).order
        return result
    }

    internal suspend fun cloudClose(copyDown: Boolean = false) = host.call(EngineDoor.CLOUD_CLOSE, listOf(copyDown))

    internal suspend fun eraseHeld() = (host.call(EngineDoor.CLOUD_ERASE_HELD, emptyList()).valueOrNull() as? DoorAnswer.Text)?.text

    internal suspend fun cloudOnline() = host.call(EngineDoor.CLOUD_ONLINE, emptyList())
    internal suspend fun cloudVisible() = host.call(EngineDoor.CLOUD_VISIBLE, emptyList())

    internal suspend fun cloudHidden() = host.call(EngineDoor.CLOUD_HIDDEN, emptyList())

    internal suspend fun cloudRefresh() = host.call(EngineDoor.CLOUD_REFRESH, emptyList())

    internal suspend fun cloudFlush() = host.call(EngineDoor.CLOUD_FLUSH, emptyList())

    suspend fun newRecord(now: Instant, locale: Locale, zone: String): String? =
        text(EngineDoor.NEW_RECORD_JSON, now.wire(), deviceId, locale.toLanguageTag(), zone)

    internal suspend fun chatEdits(record: String, edit: EngineEdit.ChatEdits, seen: Seen): ChatEditsPreview? =
        optional(EngineDoor.CHAT_EDITS_JSON, listOf(record, edit.edits.toString(), Instant.now().wire(), deviceId,
            edit.today, Json.encodeToString(seen.choices)), ChatEditsPreview.serializer())

    internal suspend fun chatContext(record: String, now: Instant): String? =
        text(EngineDoor.CHAT_CONTEXT_JSON, record, now.wire(), deviceId)

    /** "si" or "conventional". */
    suspend fun phoneUnitSystem(locale: Locale, zone: String): String? =
        text(EngineDoor.PHONE_UNIT_SYSTEM, locale.toLanguageTag(), zone, locale.measurement(), locale.regionMeasurement())

    private suspend fun text(door: EngineDoor, vararg args: String): String? =
        (host.call(door, args.toList()).valueOrNull() as? DoorAnswer.Text)?.text

    suspend fun history(record: String, metric: String, series: String?, now: Instant, choices: Map<String, String> = emptyMap()): EngineResult<MetricHistory> =
        host.call(
            EngineDoor.HISTORY_JSON,
            listOf(record, metric, now.wire(), deviceId, Json.encodeToString(choices)) + listOfNotNull(series),
        ).read(MetricHistory.serializer())

    suspend fun aboutPage(metric: String): LibraryLink? = optional(EngineDoor.ABOUT_PAGE_FOR, listOf(metric), LibraryLink.serializer())

    suspend fun guideLink(place: String, key: String): LibraryLink? = optional(EngineDoor.GUIDE_LINK_FOR, listOf(place, key), LibraryLink.serializer())

    suspend fun libraryPage(id: String): LibraryPage? = optional(EngineDoor.LIBRARY_PAGE_JSON, listOf(id), LibraryPage.serializer())

    suspend fun libraryReading(id: String): LibraryReading? = optional(EngineDoor.LIBRARY_READING_JSON, listOf(id), LibraryReading.serializer())

    suspend fun libraryFigure(id: String): LibraryFigureArt? = optional(EngineDoor.LIBRARY_FIGURE_JSON, listOf(id), LibraryFigureArt.serializer())

    /** The asks are `contract-onboarding-plan.ts`'s and `contract-typed.ts`'s, as JSON. */
    suspend fun onboardingPlan(ask: String): OnboardingPlanAnswer? = optional(EngineDoor.ONBOARDING_PLAN_JSON, listOf(ask), OnboardingPlanAnswer.serializer())

    suspend fun onboardingAnswer(ask: String): OnboardingAnswerResult? =
        optional(EngineDoor.ONBOARDING_ANSWER_JSON, listOf(ask), OnboardingAnswerResult.serializer())

    suspend fun typedEntry(ask: String): TypedEntryResult? = optional(EngineDoor.TYPED_ENTRY_JSON, listOf(ask), TypedEntryResult.serializer())

    /** `units` is "si" or "conventional". */
    suspend fun otherUnit(metric: String, typed: String, units: String): OtherUnitOffer? =
        optional(EngineDoor.OTHER_UNIT_JSON, listOf(metric, typed, units), OtherUnitOffer.serializer())

    /** The dose a typed one saves, or the engine's words for why it does not. The asks are `contract-supplement-dose.ts`'s, as JSON. */
    suspend fun supplementDose(ask: String): EngineResult<SupplementDoseSave> = host.call(EngineDoor.SUPPLEMENT_DOSE_SAVE_JSON, listOf(ask)).read(SupplementDoseSave.serializer())

    suspend fun bloodTestSearch(ask: String): BloodTestSearch? = optional(EngineDoor.BLOOD_TEST_SEARCH_JSON, listOf(ask), BloodTestSearch.serializer())

    suspend fun supplementSearch(ask: String): SupplementSearch? = optional(EngineDoor.SUPPLEMENT_SEARCH_JSON, listOf(ask), SupplementSearch.serializer())

    /** What Save does on a medicine's sheet. The ask is `contract-medicine-sheet.ts`'s, as JSON. */
    suspend fun medicineSave(ask: String): MedicineSheetSave? = optional(EngineDoor.MEDICINE_SHEET_SAVE_JSON, listOf(ask), MedicineSheetSave.serializer())

    internal suspend fun chat(door: EngineDoor, history: String?, arg: String?): String? {
        val args = listOf(history) + listOfNotNull(arg) + listOf(Instant.now().wire(), deviceId)
        return (host.call(door, args).valueOrNull() as? DoorAnswer.Text)?.text
    }

    /** One step of the cloud connection, or of leaving it. The ask is `contract-cloud-step.ts`'s, as JSON. */
    suspend fun cloudStep(ask: String): CloudStep? = optional(EngineDoor.CLOUD_STEP_JSON, listOf(ask), CloudStep.serializer())

    suspend fun erase(record: String, now: Instant, history: String? = null): EngineResult<PhoneErase> =
        host.call(EngineDoor.ERASE_PHONE_JSON, listOf(record, history, now.wire(), deviceId)).read(EraseEnvelope.serializer()).map { it.value }

    // The generated phone answer omits chatErased.
    @Serializable
    class PhoneErase(val record: String, val chatHistory: String?, val chatErased: Boolean)

    @Serializable
    private class EraseEnvelope(val value: PhoneErase)

    suspend fun moveTest(record: String, seen: Seen, ask: JsonObjectBuilder.() -> Unit): MoveTestAnswer? {
        val request = buildJsonObject {
            put("record", record)
            put("deviceId", deviceId)
            put("now", Instant.now().wire())
            put("choicesJson", Json.encodeToString(seen.choices))
            put("units", seen.units)
            put("lpaUnit", seen.lpaUnit)
            ask()
        }
        val answer = host.call(EngineDoor.MOVE_TEST_JSON, listOf("$request"))
        val made = answer.read(MoveTestAnswer.serializer().nullable).valueOrNull()
        if (made is MoveTestAnswer.Saved) lastEditOrder = (answer.valueOrNull() as DoorAnswer.Text).order
        return made
    }

    /** `ask` is the rest of `value-doors.ts`'s request, after the record, the phone and the time. */
    suspend fun removeValue(record: String, ask: JsonObjectBuilder.() -> Unit): RemoveValueAnswer? {
        val request = buildJsonObject {
            put("record", record)
            put("deviceId", deviceId)
            put("now", Instant.now().wire())
            ask()
        }
        val answer = host.call(EngineDoor.REMOVE_VALUE_JSON, listOf("$request"))
        val made = answer.read(RemoveValueAnswer.serializer().nullable).valueOrNull()
        if (made is RemoveValueAnswer.Saved) lastEditOrder = (answer.valueOrNull() as DoorAnswer.Text).order
        return made
    }

    /** What the top number of a blood pressure, as typed, says of moving on to the bottom one. */
    suspend fun advance(systolic: String, diastolic: String): BpAdvance? = text(EngineDoor.BP_SYS_ADVANCE, systolic, diastolic)?.let(::BpAdvance)

    /** A typed number, or null when it does not read as one. */
    suspend fun number(typed: String): Double? = optional(EngineDoor.NUMBER_JSON, listOf(typed), Double.serializer())

    /** `from` and `to` are "si" or "conventional". */
    suspend fun convert(metric: String, value: Double, from: String, to: String): UnitConversion? =
        optional(EngineDoor.CONVERT_JSON, listOf(metric, value, from, to), UnitConversion.serializer())

    private suspend fun <T : Any> optional(door: EngineDoor, args: List<Any>, type: KSerializer<T>): T? =
        host.call(door, args).read(type.nullable).valueOrNull()

    companion object {
        private const val US = "US"
        private val iso = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

        /** JavaScript's toISOString(), milliseconds always there. */
        internal fun Instant.wire(): String = iso.format(this)
    }
}
