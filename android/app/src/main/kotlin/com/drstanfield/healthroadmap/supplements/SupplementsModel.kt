package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.record.SaveFeedback
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.drstanfield.healthroadmap.bridge.SupplementEntry
import com.drstanfield.healthroadmap.entry.EntryEffect
import com.drstanfield.healthroadmap.entry.EntryEvent
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.SharedWords
import com.drstanfield.healthroadmap.record.RecordStore
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.erasures
import com.drstanfield.healthroadmap.record.open
import com.drstanfield.healthroadmap.record.problem
import kotlinx.coroutines.launch

/** Holds the open page and what is typed in it, in memory only. */
class SupplementsModel(private val store: RecordStore) : ViewModel() {
    var state: Supplements by mutableStateOf(Supplements.Idle())
        private set

    private val brands = mutableStateMapOf<String, Brand>()

    /** No sheet, question or save, and no brand half typed for a supplement still taken. */
    internal val idle get() = state == Supplements.Idle() && brands.keys.none { current(it) != null }

    init {
        viewModelScope.launch { store.erasures.collect { send(SupplementsEvent.Erased) } }
    }

    fun send(event: SupplementsEvent) {
        if (event == SupplementsEvent.Erased) brands.clear()
        if (event is SupplementsEvent.Landed && event.words == null) (event.tap.change as? SupplementChange.Stop)?.let { brands.remove(it.key) }
        val (next, effect) = transition(state, event)
        state = next
        if (effect != null) viewModelScope.launch { send(carryOut(effect)) }
    }

    fun tap(change: SupplementChange) {
        store.open?.let { send(SupplementsEvent.Tapped(Tap(change, it.seen))) }
    }

    internal fun current(key: String) = store.open?.health?.screen?.myData?.supplements?.active?.find { it.key == key }

    internal fun brand(key: String) = brands[key] ?: Brand.Reading

    internal fun brand(content: Content.Supplement, event: Brand.Event) {
        val entry = content.taken ?: return
        val saved = entry.name.takeUnless { it == content.row.name }.orEmpty()
        val (next, effect) = brand(entry.key).transition(event, saved)
        if (next == Brand.Reading) brands.remove(entry.key) else brands[entry.key] = next
        when (effect) {
            Brand.Effect.Save -> rename(content, checkNotNull(next.pending))
            Brand.Effect.Open -> current(entry.key)?.let { open(it, content.row.name, content.day) }
            null -> Unit
        }
    }

    internal val refusal get() = brands.entries.firstNotNullOfOrNull { (key, brand) ->
        (brand as? Brand.Editing)?.words?.let { key to it }
    }

    internal fun read(key: String) {
        brands[key] = brand(key).transition(Brand.Event.Read, "").first
    }

    private fun rename(content: Content.Supplement, saving: Brand.Saving) {
        val key = checkNotNull(content.taken).key
        val seen = store.open?.seen ?: return brand(content, Brand.Event.Failed(SharedWords.NOT_SAVED))
        viewModelScope.launch {
            val result = store.save(seen) { record ->
                val name = store.supplements.named(saving.text, content.row.name) ?: return@save Result.failure(IllegalStateException())
                SupplementChange.Amend(key, name, null).editOf(record.health)
            }
            if (brand(key).pending === saving) brand(content, result.problem?.let { Brand.Event.Failed(it) } ?: Brand.Event.Saved)
        }
    }

    fun open(entry: SupplementEntry, own: String?, day: String?) {
        store.open?.let { record ->
            val data = record.health.screen.myData.supplements
            send(SupplementsEvent.PageOpened(SupplementPage.Sheet(Opened.Taken(entry, own, data.list?.words, day, data.units, record.seen))))
        }
    }

    fun search() {
        store.open?.let { record ->
            val data = record.health.screen.myData.supplements
            send(SupplementsEvent.PageOpened(SupplementPage.Search(Opened.Search(data.choices, data.takenNames.orEmpty(), record.seen))))
        }
    }

    private suspend fun carryOut(effect: SupplementsEffect): SupplementsEvent = when (effect) {
        is SupplementsEffect.Save -> SupplementsEvent.Landed(effect.tap, words(effect.tap.change, effect.tap.seen, SaveFeedback.Tick))
        is SupplementsEffect.Stop -> SupplementsEvent.Asked(effect.opened, landed(SupplementChange.Stop(effect.opened.entry.key), effect.opened))
        is SupplementsEffect.Ask -> effect.page.run { SupplementsEvent.Asked(opened, if (effect.effect == EntryEffect.SaveAnswer) save(this) else judge(this)) }
    }

    private suspend fun judge(page: SupplementPage): EntryEvent = when (page) {
        // As on the iPhone, the dose is judged on Save: "0" is refused, and is also how "0.5" starts.
        is SupplementPage.Sheet -> EntryEvent.Answered(page.turn.revision, Verdict(null, true, null))
        is SupplementPage.Search -> SupplementEvent.Found(page.turn.revision, store.supplements.search(page))
    }

    private suspend fun save(page: SupplementPage): EntryEvent = when (page) {
        is SupplementPage.Sheet -> store.supplements.read(page).run { if (amend == null) EntryEvent.Failed(words ?: SharedWords.NOT_SAVED, null) else landed(amend, page.opened) }
        is SupplementPage.Search -> page.chosen?.let { landed(SupplementChange.Add(it), page.opened) } ?: EntryEvent.Failed(SharedWords.NOT_SAVED, null)
    }

    private suspend fun landed(change: SupplementChange, opened: Opened): EntryEvent = words(change, opened.seen)?.let { EntryEvent.Failed(it, null) } ?: EntryEvent.Saved(null)

    private suspend fun words(change: SupplementChange, seen: Seen, feedback: SaveFeedback = SaveFeedback.Save): String? =
        store.save(seen, feedback) { change.editOf(it.health) }.problem
}
