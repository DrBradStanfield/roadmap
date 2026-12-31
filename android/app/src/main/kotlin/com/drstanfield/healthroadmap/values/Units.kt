package com.drstanfield.healthroadmap.values

import com.drstanfield.healthroadmap.bridge.MyDataRow
import com.drstanfield.healthroadmap.health.ValueWords
import com.drstanfield.healthroadmap.record.Seen

/** Lp(a), whose unit the record keeps. A lab test filed under that name has its own. */
val MyDataRow.hasOwnUnit: Boolean get() = series == null && metric == "lpa"

const val BLOOD_PRESSURE = "blood_pressure"

/** Blood pressure is two numbers. A lab test filed under that name is one. */
val MyDataRow.isPressure: Boolean get() = series == null && metric == BLOOD_PRESSURE

/** "si" or "conventional". */
fun Seen.unitsOf(row: MyDataRow): String = choices[row.metric] ?: units

/** The record's own units, by their names. */
val SYSTEMS = mapOf("si" to ValueWords.METRIC, "conventional" to ValueWords.US)

/** The units a test can be shown in, by their names in its menu, and the one it is in. */
class UnitMenu(val names: Map<String, String>, val chosen: String)

/** Null for a test with one unit. */
fun unitMenu(row: MyDataRow, seen: Seen, lpaUnits: List<String>): UnitMenu? = when {
    row.switchable == true -> UnitMenu(SYSTEMS, seen.unitsOf(row))
    row.hasOwnUnit -> UnitMenu(lpaUnits.associateWith { it }, seen.lpaUnit)
    else -> null
}
