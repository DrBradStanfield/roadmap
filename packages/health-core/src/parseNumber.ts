const AMBIGUOUS_COMMA = /^[+-]?[1-9]\d{0,2},\d{3}$/;
const GROUPED_THOUSANDS = /^[+-]?[1-9]\d{0,2}(,\d{3}){2,}$/;

// Arabic and Persian keypads type their own digits. Both digit blocks start on a multiple of 16.
export function asciiDigits(s: string): string {
  return s.replace(/[\u0660-\u0669\u06F0-\u06F9\u066B]/g, (c) => (c === '\u066B' ? '.' : String(c.charCodeAt(0) % 16)));
}

// Browser number inputs vary by locale. The two readings of "1,234" are 1000x apart.
// Never choose the decimal reading for an ambiguous comma.
/**
 * `range` is the input range in the unit typed, not a clinical target.
 * Grouped thousands ("1,234,567") require a range. The caller must check the bounds.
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

// Ask only after parseLocalisedNumber refuses the input.
export function commaQuestion(s: string): string | null {
  const t = asciiDigits(s).trim();
  if (GROUPED_THOUSANDS.test(t)) return 'Type the number without commas.';
  return AMBIGUOUS_COMMA.test(t) ? `Did you mean ${Number(t.replace(',', ''))} or ${Number(t.replace(',', '.'))}?` : null;
}
