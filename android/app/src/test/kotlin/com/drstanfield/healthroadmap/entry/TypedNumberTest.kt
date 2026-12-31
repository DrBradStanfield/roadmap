package com.drstanfield.healthroadmap.entry

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC5. The table health-core writes and the iPhone replays too. */
class TypedNumberTest {
    private val table = Json.parseToJsonElement(checkNotNull(javaClass.getResource("/typed-number-cases.json")).readText()).jsonObject
    private val shared = mapOf("pressure" to TypedNumber.PRESSURE, "value" to TypedNumber.VALUE, "dose" to TypedNumber.DOSE)

    @Test
    fun everyTextIsTakenOrRefusedAsHealthCoreSays() {
        val cases = table.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(cases.size >= 110)
        for (case in cases) for ((name, kind) in shared) {
            val text = case.getValue("text").jsonPrimitive.content
            val taken = case.getValue("accepts").jsonObject.getValue(name).jsonPrimitive.boolean
            if (text in OVER_THE_DOSE_LIMIT && kind == TypedNumber.DOSE) assertEquals(text, false to true, taken to kind.accepts(text))
            else assertEquals("$name: \"$text\"", taken, kind.accepts(text))
        }
    }

    @Test
    fun theWidthsAreHealthCoresAndTheIPhones() {
        for ((name, kind) in shared) table.getValue("fields").jsonObject.getValue(name).jsonObject.let { field ->
            assertEquals(name, listOf("whole", "decimals").map { field.getValue(it).jsonPrimitive.int }, listOf(kind.whole, kind.decimals))
        }
        val firstRun = File("../../ios/HealthRoadmap/Onboarding/OnboardingView.swift").readText()
        for ((name, kind) in listOf("wholeFeet" to TypedNumber.FEET, "wholeInches" to TypedNumber.INCHES)) {
            assertTrue(name, "$name = TypedNumber(whole: ${kind.whole}, decimals: ${kind.decimals})" in firstRun)
        }
    }

    @Test
    fun aRefusedKeyGoesBackAndTextOutsideTheRuleStaysEditable() {
        for (new in listOf("128 ", "128.5", "0128", "120/80")) assertEquals(new, "128", TypedNumber.PRESSURE.revert("128", new))
        assertEquals(null, TypedNumber.PRESSURE.revert("12", "128"))
        assertEquals(null, TypedNumber.PRESSURE.revert("128", ""))
        assertEquals("a stored number the box would not take", null, TypedNumber.PRESSURE.revert("128.45", "128.4"))
    }

    private companion object {
        /** The box counts digits only. The engine refuses these as they are typed. */
        val OVER_THE_DOSE_LIMIT = setOf("99999.99")
    }
}
