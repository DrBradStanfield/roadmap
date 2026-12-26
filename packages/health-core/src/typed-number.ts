import { asciiDigits } from './parseNumber';
import { SUPPLEMENT_DOSE_DECIMALS, SUPPLEMENT_DOSE_MAX } from './supplement-dose';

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

export function pressureBoxText(old: string, next: string): string {
  const digits = asciiDigits(next);
  // Joining two numbers ("12/8") would make a third.
  if (/\d[^0-9.,]+\d/.test(digits)) return old;
  // Either mark before exactly three zeros may group thousands ("1,000", "1.000").
  const cleaned = digits.replace(/[^0-9.,]/g, '').replace(/[.,](?!000$)0*$/, '');
  // Pasting text with no number must not clear the box.
  if (cleaned === '' && next !== '') return old;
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
