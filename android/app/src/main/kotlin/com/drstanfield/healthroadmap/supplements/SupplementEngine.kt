package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.bridge.EngineFailure
import com.drstanfield.healthroadmap.bridge.SupplementSearch
import com.drstanfield.healthroadmap.bridge.SupplementSearchOption
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.engine.EngineResult
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** What Save makes of a page: the change, or the engine's words for why there is none. Both are null when it could not say. */
class Read(val amend: SupplementChange.Amend?, val words: String? = null)

/** What the engine says of what is typed on a supplement's pages. The asks are `contract-supplement-dose.ts`'s. */
class SupplementEngine(private val engine: EngineClient) {

    suspend fun read(sheet: SupplementPage.Sheet): Read {
        val (taken, draft) = sheet.opened to sheet.draft
        val before = taken.start()
        val answer = engine.supplementDose(
            buildJsonObject {
                put("text", draft.dose)
                put("stored", taken.entry.dose)
                put("shown", before.dose)
                put("unit", draft.unit.orEmpty())
                put("previousUnit", before.unit.orEmpty())
            }.toString(),
        )
        if (answer !is EngineResult.Answer) return Read(null, ((answer as? EngineResult.Failure)?.failure as? EngineFailure.Refused)?.message)
        val dosed = Dosed(answer.value.dose, draft.unit).takeIf { draft.dose != before.dose || draft.unit != before.unit }
        val name = if (taken.own == null || draft.name == before.name) null else named(draft.name, taken.own) ?: return Read(null)
        return Read(SupplementChange.Amend(taken.entry.key, name, dosed))
    }

    /** Null when the engine cannot say. A kind this app does not know is not offered. */
    suspend fun search(page: SupplementPage.Search): List<SupplementSearchOption>? =
        ask(page.text, null, page.opened)?.options?.filter { it.kind == if (it.key == null) "custom" else "choice" }

    suspend fun named(text: String, own: String) = ask(text, own)?.named

    private suspend fun ask(text: String, own: String?, among: Opened.Search? = null): SupplementSearch? = engine.supplementSearch(
        buildJsonObject {
            put("search", text)
            putJsonArray("choices") {
                among?.choices?.forEach {
                    addJsonObject {
                        put("key", it.key)
                        put("name", it.name)
                    }
                }
            }
            putJsonArray("taken") { among?.taken?.forEach { add(it) } }
            own?.let { put("own", it) }
        }.toString(),
    )
}
