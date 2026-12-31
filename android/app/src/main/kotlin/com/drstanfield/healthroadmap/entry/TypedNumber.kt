package com.drstanfield.healthroadmap.entry

/** The digits a box takes before and after its decimal mark, as `typed-number.ts` holds them. A first guard only: the engine still reads the number and checks its range. */
enum class TypedNumber(val whole: Int, val decimals: Int, val limit: Int? = null) {
    /** Whole mmHg. */
    PRESSURE(3, 0),
    VALUE(5, 3),
    DOSE(5, 2, 99999),
    FEET(1, 0),
    INCHES(2, 0);

    /** Text it does not take is refused whole. Rewriting a pasted "1,234.5" could make another number. */
    fun accepts(text: String): Boolean {
        val parts = asciiDigits(text).split('.', ',')
        return parts.size <= (if (decimals > 0) 2 else 1) &&
            parts.all { part -> part.all { it in '0'..'9' } } &&
            parts[0].length <= whole && parts.getOrElse(1) { "" }.length <= decimals &&
            (limit == null || (parts.joinToString(".").toDoubleOrNull() ?: 0.0) <= limit)
    }

    /** What the box goes back to, or null to keep `new`. Text that was outside the rule already stays editable. */
    fun revert(old: String, new: String): String? = if (accepts(new) || !accepts(old)) null else old

    private fun asciiDigits(text: String) = String(CharArray(text.length) {
        when (val char = text[it]) {
            in '\u0660'..'\u0669' -> '0' + (char - '\u0660')
            in '\u06F0'..'\u06F9' -> '0' + (char - '\u06F0')
            '\u066B' -> '.'
            else -> char
        }
    })
}
