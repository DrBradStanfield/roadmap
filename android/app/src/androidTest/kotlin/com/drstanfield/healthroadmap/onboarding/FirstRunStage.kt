package com.drstanfield.healthroadmap.onboarding

import com.drstanfield.healthroadmap.bridge.OnboardingPlanPage
import com.drstanfield.healthroadmap.engine.instrumentation
import com.drstanfield.healthroadmap.entry.Entry
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.StoreStage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A first run over a folder of the test's own. `open` starts the app's part of it again, as a new launch does. */
internal class FirstRunStage(name: String) {
    val stage = StoreStage(name)
    val mark = File(stage.folder, "first-run")
    lateinit var store: RecordStore
    lateinit var model: FirstRunModel

    fun open(judge: Judge? = null): FirstRunModel {
        store = stage.store()
        return another(judge).also { model = it }
    }

    /** A second screen over the same store. */
    fun another(judge: Judge? = null): FirstRunModel = onMain { if (judge == null) FirstRunModel(store) else FirstRunModel(store, judge) }.also { it.rests() }

    fun start() {
        model.tell(FirstRunEvent.StartTapped)
    }

    fun answerThrough(last: OnboardingPlanPage) {
        for (step in listOf(OnboardingPlanPage.SEX, OnboardingPlanPage.BIRTH, OnboardingPlanPage.HEIGHT, OnboardingPlanPage.WEIGHT)) {
            model.answer(step)
            if (step == last) return
        }
    }

    fun profile(): JsonObject = Json.parseToJsonElement(stage.record.readText()).jsonObject.getValue("profile").jsonObject
    fun saved(key: String): String? = profile()[key]?.jsonPrimitive?.contentOrNull
}

internal fun <T> onMain(work: () -> T): T {
    var answer: Result<T>? = null
    instrumentation.runOnMainSync { answer = runCatching(work) }
    return checkNotNull(answer).getOrThrow()
}

internal fun waitUntil(what: String, met: () -> Boolean) {
    val end = System.currentTimeMillis() + 20_000
    while (!onMain(met)) check(System.currentTimeMillis() < end) { "never: $what" }.also { Thread.sleep(10) }
}

/** Waits until the engine and the disk have both answered. */
internal fun FirstRunModel.rests() = waitUntil("rest") {
    when (val now = state) {
        FirstRun.Deciding, FirstRun.Starting -> false
        is FirstRun.Asking -> now.question.entry !is Entry.Waiting && !now.question.busy
        else -> true
    }
}

internal fun FirstRunModel.tell(event: FirstRunEvent) {
    onMain { send(event) }
    rests()
}

internal val FirstRunModel.question: Question get() = onMain { (state as FirstRun.Asking).question }

internal fun FirstRunModel.ask(event: EntryEvent) = tell(FirstRunEvent.Asked(event))

internal fun FirstRunModel.type(text: String) = question.run { ask(QuestionEvent.BoxChanged(step, typed.box.copy(text = text))) }

internal fun FirstRunModel.goOn() = ask(EntryEvent.Continued(question.revision))

/** An invented person: male, March 1985, 178 cm, 81.5 kg, typed in metric. */
internal fun FirstRunModel.answer(step: OnboardingPlanPage) {
    check(question.step == step) { "at ${question.step}, not $step" }
    when (step) {
        OnboardingPlanPage.SEX -> return ask(QuestionEvent.SexChosen("male"))
        OnboardingPlanPage.BIRTH -> ask(QuestionEvent.BirthPicked(Birth(1985, 3)))
        else -> {
            ask(QuestionEvent.UnitsTapped(step, false))
            type(if (step == OnboardingPlanPage.HEIGHT) "178" else "81.5")
        }
    }
    goOn()
}
