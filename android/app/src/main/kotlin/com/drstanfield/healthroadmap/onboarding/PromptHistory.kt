package com.drstanfield.healthroadmap.onboarding

import kotlinx.serialization.Serializable

internal class PromptRules(val saves: Int, val days: Int, val backupSeconds: Long, val reviewSeconds: Long) {
    constructor(table: Map<String, String>) : this(
        table.getValue("backupSaves").toInt(), table.getValue("reviewDays").toInt(),
        table.getValue("backupSeconds").toLong(), table.getValue("reviewSeconds").toLong(),
    )
}

@Serializable
internal data class PromptHistory(
    val saves: Int = 0,
    val offered: Boolean = false,
    val days: Set<String> = emptySet(),
    val version: String = "",
) {
    fun changed(day: String, personal: Boolean, rules: PromptRules) = copy(
        saves = if (personal && saves < rules.saves) saves + 1 else saves,
        days = if (days.size < rules.days) days + day else days,
    )
}
