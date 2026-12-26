import { asciiDigits } from './parseNumber';
import { SUPPLEMENT_DOSE_DECIMALS, SUPPLEMENT_DOSE_MAX } from './supplement-dose';
import { sameMetricUnit } from './units-reported';

// Field widths only. `whole` and `decimals` count digits before and after the mark.
// `limit` is inclusive.
export const TYPED_NUMBER_FIELDS = {
  // Whole mmHg.
  pressure: { whole: 3, decimals: 0 },
  value: { whole: 5, decimals: 3 },
  dose: { whole: 5, decimals: SUPPLEMENT_DOSE_DECIMALS, limit: SUPPLEMENT_DOSE_MAX },
} as const;

export type TypedNumberField = keyof typeof TYPED_NUMBER_FIELDS;

export const typedFieldOf = (metric: string): TypedNumberField =>
  (metric === 'systolic_bp' || metric === 'diastolic_bp' ? 'pressure' : 'value');

export const asTyped = (metric: string, n: number): number =>
  (TYPED_NUMBER_FIELDS[typedFieldOf(metric)].decimals === 0 ? Math.round(n) : n);

export const typedText = (metric: string, n: number): string => String(asTyped(metric, n));

// A stored 120.5 and a stated 121 are no change to a blood pressure half.
export const sameAsTyped = (metric: string, a: number, b: number): boolean => asTyped(metric, a) === asTyped(metric, b);

// Refuse invalid text. A rewrite could turn "1,234.5" into another number.
export function acceptsTyped(text: string, field: TypedNumberField): boolean {
  const spec: { whole: number; decimals: number; limit?: number } = TYPED_NUMBER_FIELDS[field];
  const parts = asciiDigits(text).split(/[.,]/);
  if (parts.length > (spec.decimals > 0 ? 2 : 1) || !parts.every((part) => /^[0-9]*$/.test(part))) return false;
  if (parts[0].length > spec.whole || (parts[1]?.length ?? 0) > spec.decimals) return false;
  return spec.limit === undefined || !(Number(parts.join('.')) > spec.limit);
}

// Allow edits to a loaded value outside the rule or it could not be edited back inside it.
export function refusesTypedChange(field: TypedNumberField, old: string, next: string): boolean {
  return !acceptsTyped(next, field) && acceptsTyped(old, field);
}

// Reading the number without this text could change it: words, a unit other than the box's own, a sign, another digit.
// Lab flag arrows, brackets and an asterisk change nothing.
const CHANGES_THE_NUMBER = [
  /\p{Pd}|(?![↑↓])\p{Sm}/u,
  /[\t#\p{Sk}\p{Pi}\p{Pf}➖]/u,
  /(?![0-9])\p{N}/u,
  // 44" is in inches, so only an inches box reads it.
  /^[^'"′″]*[0-9.,]\s*['"′″]/u,
];
const WORDS = /[\p{L}%‰]/u;

/**
 * The one rule for a box that saves a health value: its number, alone or followed only by the box's own unit.
 * Any other text comes back as it came, for the box to refuse.
 */
export function numberText(text: string, isOwn: (written: string) => boolean): string {
  const [, number, unit] = /^\s*([0-9.,]+)\s*([^0-9.,\s].{0,40}?)[\s↑↓*]{0,9}$/su.exec(text) ?? [];
  if (number && isOwn(unit)) return number;
  // Compatibility forms hide letters: "㎎" is mg.
  if (WORDS.test(text.normalize('NFKC')) || CHANGES_THE_NUMBER.some((pattern) => pattern.test(text))) return text;
  const numbers = text.match(/[0-9.,]+/g) ?? [];
  return numbers.length === 1 ? numbers[0] : text.trim() && text;
}

export function pressureBoxText(old: string, next: string): string {
  const digits = asciiDigits(next);
  const two = /\d[^0-9.,]+\d/.test(digits);
  // One key can only add a mark beside a number. Dropping it would join the next digit: "12/8" is not 128.
  const oneKey = old !== '' && next.length <= old.length + 1
    && [...next].some((_, i) => old.startsWith(next.slice(0, i)) && old.endsWith(next.slice(i + 1)));
  if (oneKey && (two || (/[^0-9.,]/.test(digits) && !WORDS.test(digits)))) return next;
  // Spaces, or the slash typed after the focus has moved on from 120, change nothing.
  if (/^[\s/.,]+$/.test(digits)) return old;
  // Joining two pasted numbers ("12/8") would make a third.
  if (two) return old;
  const text = numberText(digits, (written) => sameMetricUnit('systolic_bp', 'mmHg', written));
  if (/[^0-9.,]/.test(text)) return next;
  // Either mark before exactly three zeros may group thousands ("1,000", "1.000").
  const cleaned = text.replace(/[.,](?!000$)0*$/, '');
  return refusesTypedChange('pressure', old, cleaned) ? old : cleaned;
}

// More digits could bring the number into range ("19" on the way to 190).
export function mayStillFit(typed: string, min: number, max: number): boolean {
  const n = Number(typed);
  if (!/^\d+$/.test(typed) || n === 0) return false;
  for (let lo = n * 10, span = 10; lo <= max; lo *= 10, span *= 10) {
    if (lo + span - 1 >= min) return true;
  }
  return false;
}
