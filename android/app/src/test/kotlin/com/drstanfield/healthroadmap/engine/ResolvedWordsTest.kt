package com.drstanfield.healthroadmap.engine

import com.drstanfield.healthroadmap.bridge.PhoneWords
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** US-83 AC57, US-25 AC94. */
class ResolvedWordsTest {
    private val packaged = checkNotNull(javaClass.getResource("/phone-words.json")).readText()
    private fun resolve(answer: String?) = ResolvedWords(packaged, answer)

    @Test fun everyLabelInTheGeneratedReaderHasPackagedText() {
        val reader = Json.decodeFromString<PhoneWords>(packaged)
        val groups = Json { explicitNulls = true; encodeDefaults = true }.encodeToJsonElement(PhoneWords.serializer(), reader).jsonObject
        val words = resolve(null)
        assertTrue(groups.isNotEmpty())
        for ((group, fields) in groups) {
            assertTrue(group, fields.jsonObject.isNotEmpty())
            for (key in fields.jsonObject.keys) {
                val name = "$group.$key"
                assertTrue(name, words.phoneWord(name).isNotBlank())
            }
        }
    }

    @Test fun aBadAnswerKeepsThePackage() {
        for (answer in listOf(null, "not JSON", "null", "[]", "42", "{}", """{"entry":false}""", """{"entry":{}}""")) {
            assertEquals(answer, "Now {value} {unit}", resolve(answer).phoneWord("entry.now"))
        }
    }

    @Test fun onlyUsableLabelsChange() {
        val words = resolve("""{"common":{"save":"Keep","cancel":"  ","forged":"New"},"entry":{"day":7,"correct":"{day}: correct it"},"erase":{"title":"New"},"chat":{"thinking":"","history":"Past {chats}"}}""")
        assertEquals("Keep", words.phoneWord("common.save"))
        assertEquals("Cancel", words.phoneWord("common.cancel"))
        assertEquals("Day", words.phoneWord("entry.day"))
        assertEquals("{day}: correct it", words.phoneWord("entry.correct"))
        assertEquals("Thinking…", words.phoneWord("chat.thinking"))
        assertEquals("History", words.phoneWord("chat.history"))
        assertThrows(NoSuchElementException::class.java) { words.phoneWord("common.forged") }
        assertThrows(NoSuchElementException::class.java) { words.phoneWord("erase.title") }
    }

    @Test fun placesKeepTheirNamesAndCountsInAnyOrder() {
        val original = "Now {value} {unit}"
        val bad = listOf("null", "42", "false", "[]", "{}", "\"\"", "\" \\n \"", "\"\\u0085\"", "\"Now\"", "\"{value}\"",
            "\"{value} {other}\"", "\"{value} {unit} {unit}\"", "\"{{value}} {unit}\"", "\"{value} {unit\"", "\"{value}{unit}}\"")
        val cases = bad.map { it to original } + listOf("\"{unit}: {value}\"" to "{unit}: {value}", "\"Is {value} {unit} now\"" to "Is {value} {unit} now")
        for ((sent, expected) in cases) {
            val words = resolve("""{"entry":{"now":$sent}}""")
            assertEquals(sent, expected, words.phoneWord("entry.now"))
        }
        assertEquals("Now {unit} text", original.filled("value" to "{unit}", "unit" to "text"))
        assertEquals("{other}", "{other}".filled("value" to "text"))
    }
}
