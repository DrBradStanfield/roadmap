package com.drstanfield.healthroadmap.medicines

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.MedicineSheetSave
import com.drstanfield.healthroadmap.bridge.RecordMedicineRow
import com.drstanfield.healthroadmap.engine.EngineClient
import com.drstanfield.healthroadmap.entry.Verdict
import com.drstanfield.healthroadmap.health.Health
import com.drstanfield.healthroadmap.record.RecordChanged
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

private const val CLOSE = "close"
private const val WRITE = "write"

/** What the engine says Save does. */
class MedicineEngine(private val engine: EngineClient) {
    @Serializable
    private class Ask(val row: RecordMedicineRow, val held: MedicineDraft)

    internal suspend fun save(row: RecordMedicineRow, draft: MedicineDraft): MedicineSheetSave? = engine.medicineSave(json.encodeToString(Ask(row, draft)))

    suspend fun judge(sheet: MedicineSheet): Verdict? = save(sheet.opened.row, sheet.draft)?.let { Verdict(null, it.kind == CLOSE || it.kind == WRITE, null) }

    /** Null when nothing was changed, or `health` holds the answer already. The engine's edit does not say which medicine the sheet showed, so one that changed since is refused here. */
    suspend fun editOf(sheet: MedicineSheet, health: Health): Result<EngineEdit?> = runCatching {
        val row = sheet.opened.row
        val now = health.screen.myData.medicines.orEmpty().find { it.key == row.key }
        val save = checkNotNull(save(row, sheet.draft))
        when {
            save.kind == CLOSE -> null
            now == row -> checkNotNull(save.answer).run { EngineEdit.Medicine(key, status, drug, dose) }
            now != null && save(now, sheet.draft)?.kind == CLOSE -> null
            else -> throw RecordChanged()
        }
    }.onFailure { if (it is CancellationException) throw it }

    private companion object {
        /** The ask is strict: a null field is left out. */
        val json = Json {
            classDiscriminator = "kind"
            explicitNulls = false
        }
    }
}
