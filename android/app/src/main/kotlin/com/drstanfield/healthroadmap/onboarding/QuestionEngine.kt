package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OnboardingPlanAnswer
import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineClient.Companion.wire
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.entry.edit
import com.drstanfield.healthroadmap.record.OpenRecord
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** What the engine says about the first questions and what is typed in them. Every answer is null when it cannot give one. */
class QuestionEngine(private val engine: EngineClient) {

    suspend fun welcomeUnits() = engine.phoneUnitSystem(Locale.getDefault(), ZoneId.systemDefault().id)

    /** Asked without the Apple Health page, which this app has no like of. */
    suspend fun plan(record: OpenRecord): OnboardingPlanAnswer? = off {
        val profile = record.profile
        val weight = record.weight
        val ask = buildJsonObject {
            put("healthPage", false)
            putJsonObject("profile") {
                put("sex", profile.sex != null)
                put("birth", profile.birthYear?.let { Json.encodeToJsonElement(StoredBirth(it, profile.birthMonth, Instant.now().wire())) } ?: JsonPrimitive(false))
                put("height", profile.height != null)
            }
            put("hasWeight", weight != null)
            put("weightDay", weight?.day)
            put("today", today())
            put("healthAsked", false)
            put("onlyMissing", false)
            put("fromHealth", JsonArray(emptyList()))
        }
        engine.onboardingPlan(ask.toString())
    }

    /** The boxes as the record fills them, in its own units. */
    suspend fun draft(record: OpenRecord): Draft = off {
        Draft(
            record.profile.sex,
            Birth(record.profile.birthYear, record.profile.birthMonth),
            Typed(recorded(record, OnboardingPlanPage.HEIGHT, record.units(OnboardingPlanPage.HEIGHT) == US)),
            Typed(recorded(record, OnboardingPlanPage.WEIGHT, record.units(OnboardingPlanPage.WEIGHT) == US)),
        )
    }

    suspend fun judge(question: Question): Verdict? = off {
        val saved = question.record.profile
        when (question.step) {
            OnboardingPlanPage.SEX -> ask(SexAsk("sex", question.draft.sex, saved.sex))
            OnboardingPlanPage.BIRTH -> ask(BirthAsk("birth", question.draft.birth, Birth(saved.birthYear, saved.birthMonth), Instant.now().wire()))
            OnboardingPlanPage.HEIGHT, OnboardingPlanPage.WEIGHT -> question.typed.run {
                val seen = question.record.seen
                val weight = question.record.weight?.value?.toDoubleOrNull()
                ask(BoxAsk(question.step.metric, seen.units, seen.lpaUnit, seen.epoch, seen.choices, today(), edited, box, switched, weight))
            }
            OnboardingPlanPage.HEALTH, OnboardingPlanPage.REVIEW -> null
        }
    }

    /** The answer shown in the other units. It never changes the record's. */
    suspend fun switched(question: Question, us: Boolean): Typed? = off {
        val typed = question.typed
        val own = typed.own
        when {
            us == typed.box.us -> typed
            !typed.edited -> Typed(recorded(question.record, question.step, us))
            us == own.us -> typed.copy(box = own, switched = null)
            else -> converted(question, own, us)?.let { typed.copy(box = it, switched = Switched(own, it)) }
                ?: typed.copy(box = typed.box.copy(us = us), switched = null)
        }
    }

    /** Asks what `own` would save in a record of the other units, so the engine alone reads what was typed. */
    private suspend fun converted(question: Question, own: Box, us: Boolean): Box? {
        val seen = question.record.seen
        val metric = question.step.metric
        val edit = ask(BoxAsk(metric, systemOf(us), seen.lpaUnit, seen.epoch, emptyMap(), today(), true, own, null, null))?.edit?.getOrNull()
        val feet = (edit as? EngineEdit.Profile)?.heightFeet
        return when {
            edit is EngineEdit.Add -> shown(metric, edit.value, systemOf(us), us)
            edit is EngineEdit.Profile && feet != null -> shown(metric, feet * INCHES_IN_A_FOOT + (edit.heightInches ?: 0.0), US, us)
            edit is EngineEdit.Profile -> edit.height?.let { shown(metric, it, systemOf(us), us) }
            else -> null
        }
    }

    private suspend fun recorded(record: OpenRecord, step: OnboardingPlanPage, us: Boolean): Box {
        val value = if (step == OnboardingPlanPage.WEIGHT) record.weight?.value else record.profile.height
        return value?.toDoubleOrNull()?.let { shown(step.metric, it, record.units(step), us) } ?: Box.empty(us)
    }

    private suspend fun shown(metric: String, value: Double, from: String, us: Boolean): Box? = engine.convert(metric, value, from, systemOf(us))?.let { answer ->
        val height = answer.feetInches.takeIf { us }
        if (height == null) Box(us, answer.text, "", "") else Box(us, "", height.feet.toString(), height.inches.toString())
    }

    private suspend inline fun <reified T> ask(ask: T): Verdict? =
        engine.onboardingAnswer(Json.encodeToString(ask))?.run { Verdict(message, canContinue, editJson) }

    private suspend fun <T> off(work: suspend () -> T): T = withContext(Dispatchers.Default) { work() }

    private companion object {
        const val INCHES_IN_A_FOOT = 12
        fun today(): String = LocalDate.now().toString()
        val OnboardingPlanPage.metric get() = name.lowercase()
        fun OpenRecord.units(step: OnboardingPlanPage) = choices[step.metric]?.takeIf { step == OnboardingPlanPage.WEIGHT } ?: health.screen.myData.unitSystem
    }
}

internal const val US = "conventional"
internal fun systemOf(us: Boolean) = if (us) US else "si"

val OpenRecord.profile get() = health.screen.myData.profile
val OpenRecord.weight get() = health.screen.myData.vitals.find { it.metric == "weight" }?.latest

// The engine refuses a key it does not know and a missing one, so these have no defaults but the one that may be left out.
@Serializable
private class StoredBirth(val year: Long, val month: Long?, val today: String)

@Serializable
private class SexAsk(val step: String, val sex: String?, val saved: String?)

@Serializable
private class BirthAsk(val step: String, val birth: Birth, val saved: Birth, val today: String)

@Serializable
private class BoxAsk(
    val step: String,
    val units: String,
    val lpaUnit: String,
    val epoch: Long,
    val choices: Map<String, String>,
    val day: String,
    val edited: Boolean,
    val box: Box,
    val switched: Switched? = null,
    val recordWeight: Double?,
)
