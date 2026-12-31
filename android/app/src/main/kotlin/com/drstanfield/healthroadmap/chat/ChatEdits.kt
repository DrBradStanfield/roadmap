package com.drstanfield.healthroadmap.chat

import com.drstanfield.healthroadmap.bridge.*
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.record.SaveResult
import com.drstanfield.healthroadmap.record.Seen
import com.drstanfield.healthroadmap.record.problem
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement

internal sealed class Banner(val lines: List<ChatEditLine>, val edit: EngineEdit?, val seen: Seen) : Unprinted() {
    class Updated(part: ChatEditMedications, seen: Seen) : Banner(part.lines, part.undo?.let {
        kotlin.runCatching { Json.decodeFromJsonElement<EngineEdit>(it) as? EngineEdit.ChatUndo }.getOrNull()
    }, seen)

    class Review(val part: ChatEditReview, val change: EngineEdit.ChatEdits, seen: Seen) :
        Banner(part.lines, change.copy(part = "review", seen = part.seen).takeIf { part.refusal == null }, seen)

    class Missing(val key: String, seen: Seen) : Banner(emptyList(), null, seen)
    class Problem(val words: String, seen: Seen) : Banner(emptyList(), null, seen)
}

internal sealed interface EditEvent
internal object DropEdits : EditEvent
internal class Apply(val banner: Banner) : EditEvent
internal class Dismiss(val banner: Banner) : EditEvent
internal class Finished(val writing: ChatEdits.Writing, val result: SaveResult) : EditEvent
internal class Taken(val seen: Seen, val change: EngineEdit.ChatEdits, val preview: ChatEditsPreview, val result: SaveResult) : EditEvent
internal class Unreadable(val seen: Seen, val word: String) : EditEvent

internal sealed class ChatEdits(val banners: List<Banner>) {
    class Ready(banners: List<Banner> = emptyList()) : ChatEdits(banners)
    class Writing(banners: List<Banner>, val banner: Banner, val edit: EngineEdit) : ChatEdits(banners)

    fun transition(event: EditEvent): ChatEdits = when {
        event == DropEdits -> Ready()
        event is Finished && this === event.writing -> Ready(banners.mapNotNull { banner ->
            val problem = event.result.problem
            when {
                banner !== event.writing.banner -> banner
                problem == null -> null
                banner is Banner.Review -> Banner.Review(banner.part.copy(refusal = problem), banner.change, banner.seen)
                else -> Banner.Problem(problem, banner.seen)
            }
        })
        this is Writing -> this
        event is Dismiss -> Ready(banners - event.banner)
        event is Apply && event.banner in banners && event.banner.edit != null -> Writing(banners, event.banner, event.banner.edit)
        event is Taken -> Ready(merged(event))
        event is Unreadable -> Ready(banners.filterIsInstance<Banner.Updated>() + Banner.Missing(event.word, event.seen))
        else -> this
    }

    private fun merged(taken: Taken) = buildList {
        val meds = taken.preview.medications
        val review = taken.preview.review
        if (meds == null) addAll(banners.filterIsInstance<Banner.Updated>())
        else {
            val refusal = meds.refusal ?: taken.result.problem
            add(if (refusal == null) Banner.Updated(meds, taken.seen) else Banner.Problem(refusal, taken.seen))
        }
        if (review == null) addAll(banners.filterIsInstance<Banner.Review>())
        else add(Banner.Review(review, taken.change, taken.seen))
    }
}
