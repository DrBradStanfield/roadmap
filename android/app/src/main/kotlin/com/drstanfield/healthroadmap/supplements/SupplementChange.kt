package com.drstanfield.healthroadmap.supplements

import com.drstanfield.healthroadmap.bridge.EngineEdit
import com.drstanfield.healthroadmap.bridge.SupplementSearchOption
import com.drstanfield.healthroadmap.entry.Unprinted
import com.drstanfield.healthroadmap.health.Content
import com.drstanfield.healthroadmap.health.Health

/** One change a person asked for. The engine's edit writes the name, dose, unit and status together, so it is worked out in the save's own turn. */
sealed interface SupplementChange {
    data class Tick(val row: String) : Unprinted(), SupplementChange
    data class Stop(val key: String) : Unprinted(), SupplementChange
    data class TakeAgain(val key: String) : Unprinted(), SupplementChange
    data class Add(val option: SupplementSearchOption) : Unprinted(), SupplementChange

    /** Null is what the person did not touch, and stays as the record has it then. */
    data class Amend(val key: String, val name: String?, val dosed: Dosed?) : Unprinted(), SupplementChange
}

data class Dosed(val dose: Double?, val unit: String?) : Unprinted()

/** Null when `health` holds the change already. A failure when it no longer holds what the change is about. */
fun SupplementChange.editOf(health: Health): Result<EngineEdit?> = runCatching {
    val data = health.screen.myData.supplements
    fun taken(key: String) = data.active.find { it.key == key }
    when (this) {
        is SupplementChange.Tick -> health.lines.firstNotNullOf { line -> (line.content as? Content.Supplement)?.takeIf { it.row.key == row } }.tick?.run { edit(key, name, dose, unit) }
        is SupplementChange.Stop -> taken(key)?.run { edit(key, name, dose, unit, "stopped") }
        is SupplementChange.TakeAgain -> if (taken(key) != null) null else data.stopped.first { it.key == key }.run { edit(key, name, dose, unit) }
        is SupplementChange.Add -> when {
            option.key == null -> EngineEdit.CustomSupplement(option.name)
            taken(option.key) != null -> null
            else -> data.choices.first { it.key == option.key }.run { edit(key, name, dose, unit) }
        }
        is SupplementChange.Amend -> data.active.first { it.key == key }.let { now ->
            val next = now.copy(name = name ?: now.name, dose = if (dosed == null) now.dose else dosed.dose, unit = if (dosed == null) now.unit else dosed.unit)
            if (next == now) null else next.run { edit(key, name, dose, unit) }
        }
    }
}

private fun edit(key: String, name: String, dose: Double?, unit: String?, status: String = "active") = EngineEdit.Supplement(key, name, dose, unit, status)
