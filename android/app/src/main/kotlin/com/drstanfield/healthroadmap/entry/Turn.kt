package com.drstanfield.healthroadmap.entry

import com.drstanfield.healthroadmap.bridge.BpAdvance
import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.OtherUnitOffer
import com.drstanfield.healthroadmap.record.OpenRecord

/** Prints only its name. A data class would print what the person typed. */
abstract class Unprinted {
    final override fun toString(): String = javaClass.simpleName
}

/** What the engine says of a typed answer: its words, and the edit that saves it. With no edit the record holds the answer already. */
data class Verdict(val message: String?, val canSave: Boolean, val editJson: String?, val offer: OtherUnitOffer? = null, val advance: BpAdvance? = null) : Unprinted()

/** One typed answer on its way to the record. Any change to what is typed is a new `revision`, and an engine answer or a tap that names another does nothing. */
data class Turn(val revision: Int = 0, val entry: Entry = Entry.Waiting()) {
    val busy: Boolean get() = entry == Entry.Saving
    val canSave: Boolean get() = (entry as? Entry.Judged)?.answer?.canSave == true

    /** Why the last save failed. */
    val words: String? get() = (entry as? Entry.Waiting)?.words ?: (entry as? Entry.Judged)?.words

    /** What is typed can change now. */
    val open: Boolean get() = entry is Entry.Waiting || entry is Entry.Judged

    fun changed(words: String? = null) = Turn(revision + 1, Entry.Waiting(words))
    fun saving() = Turn(revision + 1, Entry.Saving)
}

sealed interface Entry {
    /** The engine has not answered for this revision. `words` say why the last save failed. */
    data class Waiting(val words: String? = null) : Entry

    /** `answer` is null when the engine could not give one. */
    data class Judged(val answer: Verdict?, val words: String? = null) : Entry

    /** A save, or a change of a test's units, is under way. */
    data object Saving : Entry

    /** The day holds a value already. `replace` corrects it to the one typed. */
    data class Occupied(val replace: EngineEdit) : Unprinted(), Entry
}

sealed interface EntryEvent {
    /** What one page's own controls do to what is typed. */
    interface Typed : EntryEvent

    data class Answered(val revision: Int, val answer: Verdict?) : EntryEvent
    data class Continued(val revision: Int) : EntryEvent
    data object Replaced : EntryEvent
    data object Declined : EntryEvent

    /** `record` is the one now open, if one is. */
    data class Saved(val record: OpenRecord?) : EntryEvent
    data class Failed(val words: String, val record: OpenRecord?, val replace: EngineEdit? = null) : Unprinted(), EntryEvent
}

sealed interface EntryEffect {
    data object Judge : EntryEffect

    /** What is typed is judged once more as it is saved, so what is saved is what the engine says of it then. */
    data object SaveAnswer : EntryEffect
    data class SwitchUnits(val to: String) : EntryEffect
    data class Replace(val edit: EngineEdit) : Unprinted(), EntryEffect
}

fun Turn.on(event: EntryEvent): Pair<Turn, EntryEffect?> = when (entry) {
    Entry.Saving -> when {
        event !is EntryEvent.Failed -> this to null
        event.replace != null -> copy(entry = Entry.Occupied(event.replace)) to null
        else -> changed(event.words) to EntryEffect.Judge
    }
    is Entry.Occupied -> when (event) {
        EntryEvent.Replaced -> saving() to EntryEffect.Replace(entry.replace)
        EntryEvent.Declined -> changed() to EntryEffect.Judge
        else -> this to null
    }
    is Entry.Waiting -> if (event is EntryEvent.Answered && revision == event.revision) copy(entry = Entry.Judged(event.answer, entry.words)) to null else this to null
    is Entry.Judged -> if (event is EntryEvent.Continued && revision == event.revision && canSave) saving() to EntryEffect.SaveAnswer else this to null
}
