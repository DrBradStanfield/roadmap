/** 1-3 digits (no leading 0), a comma and exactly 3 digits. */
const AMBIGUOUS_COMMA = /^[+-]?[1-9]\d{0,2},\d{3}$/;
const GROUPED_THOUSANDS = /^[+-]?[1-9]\d{0,2}(,\d{3}){2,}$/;

/** Arabic-Indic and extended (Persian) digits and the Arabic decimal mark as ASCII: an
 *  Arabic or Persian keypad types its own, and web and iPhone read them alike (US-25 AC39).
 *  Both digit blocks start on a multiple of 16, so a digit's value is its code mod 16. */
export function asciiDigits(s: string): string {
  return s.replace(/[\u0660-\u0669\u06F0-\u06F9\u066B]/g, (c) => (c === '\u066B' ? '.' : String(c.charCodeAt(0) % 16)));
}

/**
 * Locale-aware decimal parser.
 *
 * Accepts both period and comma as decimal separators ("0.5" and "0,5"),
 * since European locales (German, French, Italian) use comma. Browsers'
 * built-in `<input type="number">` is inconsistent across locales, so we
 * normalise on parse rather than relying on the input element.
 *
 * One comma before exactly three digits ("1,234") is US thousands (1234) or
 * a European decimal (1.234), 1000x apart (US-02 AC7). It reads as thousands
 * only when they are inside `range` (the test's input range in the unit typed,
 * not a clinical target) and the decimal reading is below it; the decimal
 * reading is never chosen. Otherwise it is refused, and `commaQuestion` says
 * what to ask. Two or more comma groups ("1,234,567") are thousands, read only
 * against a range, which the caller then checks. A comma and a dot together
 * are refused. Arabic-Indic digits read as their ASCII twins (`asciiDigits`).
 */
export function parseLocalisedNumber(s: string, range?: { min: number; max: number }): number | undefined {
  const t = asciiDigits(s).trim();
  if (AMBIGUOUS_COMMA.test(t)) {
    const thousands = Number(t.replace(',', ''));
    const inRange = !!range && thousands >= range.min && thousands <= range.max && Number(t.replace(',', '.')) < range.min;
    return inRange ? thousands : undefined;
  }
  if (GROUPED_THOUSANDS.test(t)) {
    const n = Number(t.replace(/,/g, ''));
    return range && Number.isFinite(n) ? n : undefined;
  }
  // Plain decimals only: Number() would also read "0x10", "1e3", "Infinity".
  const normalised = t.replace(/,/g, '.');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(normalised)) return undefined;
  const n = Number(normalised);
  return Number.isFinite(n) ? n : undefined;
}

/** What to ask about a number `parseLocalisedNumber` refused for its commas:
 *  "Did you mean 1234 or 1.234?", or, for grouped thousands with no range to
 *  check them, to type it plainly; null when the comma is not the reason. */
export function commaQuestion(s: string): string | null {
  const t = asciiDigits(s).trim();
  if (GROUPED_THOUSANDS.test(t)) return 'Type the number without commas.';
  return AMBIGUOUS_COMMA.test(t) ? `Did you mean ${Number(t.replace(',', ''))} or ${Number(t.replace(',', '.'))}?` : null;
}
