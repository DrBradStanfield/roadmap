package com.drstanfield.healthroadmap.health

import com.drstanfield.healthroadmap.onboarding.TourPlan
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The words both phones ask in, from health-core's `shared-constants.json`, which the app packs. */
@Serializable
class QuestionWords(val tour: TourPlan, val welcomeWords: WelcomeWords, val questionWords: Questions, val entryWords: Entry, val reminderWords: Reminders, val eraseWords: Erase, val screeningWords: Screening, val supplementWords: Supplement, val medicineWords: Medicine, val bloodTestWords: BloodTest, val chartWords: Chart, val figureWords: Figure, val documentWords: Document, val phoneWords: Phone, val birthYearMin: Int, val lpaUnits: List<String>, val advancePauseMs: Long) {
    @Serializable
    class Questions(
        val `continue`: String,
        val progress: String,
        val sex: String,
        val female: String,
        val male: String,
        val sexTitle: String,
        val sexDetail: String,
        val month: String,
        val year: String,
        val birthTitle: String,
        val birthDetail: String,
        val height: String,
        val heightTitle: String,
        val heightDetail: String,
        val weightTitle: String,
        val weightDetail: String,
        val units: String,
        val cm: String,
        val ftIn: String,
        val kg: String,
        val lb: String,
        val ft: String,
        val inch: String,
        val feet: String,
        val inches: String,
        val centimetres: String,
        val pounds: String,
        val kilograms: String,
        val weightOccupied: String,
        val replaceWeight: String,
    )

    @Serializable
    class Entry(
        val save: String,
        val cancel: String,
        val day: String,
        val unit: String,
        val now: String,
        val correct: String,
        val placeholder: String,
        val systolic: String,
        val diastolic: String,
        val occupied: String,
        val pressureOccupied: String,
        val replace: String,
        val kept: String,
        val printedUnit: String,
    )

    @Serializable
    class Reminders(val title: String, val unused: String, val openSettings: String, val toggle: String, val settings: String, val detail: String, val sender: String, val body: String)

    @Serializable
    class Erase(
        val title: String,
        val detail: String,
        val confirmTitle: String,
        val confirmDetail: String,
        val confirm: String,
        val damaged: String,
        val deleted: String,
        val notConfirmed: String,
        val notRead: String,
        val notSaved: String,
    )

    @Serializable
    class Screening(
        val add: String,
        val addTest: String,
        val edit: String,
        val editTest: String,
        val past: String,
        val latest: String,
        val next: String,
        val `when`: String,
        val clearDate: String,
        val removeTest: String,
        val removeTitle: String,
        val remove: String,
        val done: String,
    )

    @Serializable
    class Supplement(
        val dose: String,
        val stop: String,
        val stopDetail: String,
        val stopTitle: String,
        val stopNow: String,
        val addTitle: String,
        val search: String,
        val addName: String,
        val featured: String,
    )

    @Serializable
    class BloodTest(val addTitle: String, val search: String, val addName: String)

    /** `ranges` are said, by the letters on the picker. */
    @Serializable
    class Chart(
        val previous: String,
        val today: String,
        val yesterday: String,
        val latest: String,
        val none: String,
        val empty: String,
        val changes: String,
        val all: String,
        val allTitle: String,
        val ranges: Map<String, String>,
    )

    @Serializable
    class Figure(val step: String, val showStep: String, val paused: String)

    @Serializable
    class Document(val scans: String, val others: String, val noDate: String)

    /** `statuses` are the engine's own, in the order they are asked. */
    @Serializable
    class Medicine(
        val status: String,
        val medicine: String,
        val dose: String,
        val other: String,
        val notSure: String,
        val record: String,
        val change: String,
        val statuses: Map<String, String>,
    )

    /** Where the record is kept, while Android has no cloud. */
    @Serializable
    class Phone(val place: String, val placeDetail: String)

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        fun read(text: String): QuestionWords = json.decodeFromString(text)
    }
}
