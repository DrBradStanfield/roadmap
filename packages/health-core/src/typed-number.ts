// US-25 AC17b, AC33, AC39: what each number box takes as it is typed. Field widths,
// not clinical limits: the engine's range check still decides what is saved. The rule is
// written here once; a keystroke guard cannot wait on the async engine, so each native
// client holds its own copy (iPhone: TypedNumber.swift), pinned to these by
// __fixtures__/typed-number-cases.json (typed-number-cases.test.ts).
import { asciiDigits } from './parseNumber';
import { SUPPLEMENT_DOSE_DECIMALS, SUPPLEMENT_DOSE_MAX } from './supplement-dose';

/** Per box: most digits before the decimal mark, most after it (0: no mark), and the
 *  largest value, inclusive, where one applies past the digit counts. */
export const TYPED_NUMBER_FIELDS = {
  /** Blood pressure: whole mmHg. */
  pressure: { whole: 3, decimals: 0 },
  /** A measurement or blood test: PSA's range ends at 10000. */
  value: { whole: 5, decimals: 3 },
  /** A supplement dose: vitamin D runs to 50,000 IU (US-06 AC25). */
  dose: { whole: 5, decimals: SUPPLEMENT_DOSE_DECIMALS, limit: SUPPLEMENT_DOSE_MAX },
} as const;

export type TypedNumberField = keyof typeof TYPED_NUMBER_FIELDS;

/** The box a measurement's number is typed in: a blood pressure half in the pressure box, any other in the value box. */
export const typedFieldOf = (metric: string): TypedNumberField =>
  (metric === 'systolic_bp' || metric === 'diastolic_bp' ? 'pressure' : 'value');

/** A stated number as its box would hold it (US-02 AC21): a whole-number box's rounded, halves up (`Math.round`, as every
 *  screen shows a blood pressure, US-75 AC4), so 120.5 is 121; any other as stated. */
export const asTyped = (metric: string, n: number): number =>
  (TYPED_NUMBER_FIELDS[typedFieldOf(metric)].decimals === 0 ? Math.round(n) : n);

/** A stored number as its box starts out (a prefill): a stored 120.5 blood pressure half is "121", as every screen shows
 *  it, so the box never opens on a number it refuses (US-02 AC20). */
export const typedText = (metric: string, n: number): string => String(asTyped(metric, n));

/** Whether two numbers are one as their box holds them: a stated 120.5 over a stored 120.5, or a stored 120.5 under a
 *  stated 121, is no change to a blood pressure half (US-02 AC21). */
export const sameAsTyped = (metric: string, a: number, b: number): boolean => asTyped(metric, a) === asTyped(metric, b);

/** Whether `text` fits `field` as typed: digits, at most one decimal mark of either kind
 *  (none where the field has no decimals), and no more digits or value than it holds. An
 *  Arabic or Persian keypad's digits and decimal mark count as the reader maps them
 *  (`asciiDigits`), so a box takes what it can read.
 *  Anything else is refused, never rewritten: a rewrite could turn "1,234.5" into another number. */
export function acceptsTyped(text: string, field: TypedNumberField): boolean {
  const spec: { whole: number; decimals: number; limit?: number } = TYPED_NUMBER_FIELDS[field];
  const parts = asciiDigits(text).split(/[.,]/);
  if (parts.length > (spec.decimals > 0 ? 2 : 1) || !parts.every((part) => /^[0-9]*$/.test(part))) return false;
  if (parts[0].length > spec.whole || (parts[1]?.length ?? 0) > spec.decimals) return false;
  return spec.limit === undefined || !(Number(parts.join('.')) > spec.limit);
}

/** Whether a box undoes a change from `old` to `next`: it breaks the rule and `old` kept it.
 *  A loaded value that breaks the rule (a stored 100000 IU dose) is never held, or the box
 *  could not be edited back inside it. */
export function refusesTypedChange(field: TypedNumberField, old: string, next: string): boolean {
  return !acceptsTyped(next, field) && acceptsTyped(old, field);
}

/** What a blood pressure box holds after a change to `next` (a paste, a drop, a key) from `old` (US-02 AC20): `next`
 *  with everything but its digits and decimal marks removed ("120 mmHg" is "120"), or `old` when that breaks the
 *  pressure rule ("120.5", "120,5", "1205"): the change is refused as a typed key is, and no words are shown. */
export function pressureBoxText(old: string, next: string): string {
  // A decimal mark followed only by zeros changes no number ("120.0", "120,00", "120."), so it goes; either mark before
  // exactly three zeros may group thousands ("1,000", "1.000"), so it stays and is refused.
  const cleaned = asciiDigits(next).replace(/[^0-9.,]/g, '').replace(/[.,](?!000$)0*$/, '');
  // Text with no number in it ("abc" or spaces pasted over "120") changes nothing; emptying the box is still a change.
  if (cleaned === '' && next !== '') return old;
  return refusesTypedChange('pressure', old, cleaned) ? old : cleaned;
}

/** Whether a whole number still being typed could reach the range with more
 *  digits ("19" on the way to 190), so its range error waits for the field to
 *  be left (US-02 AC9). A number too big, or one no further digit can bring in
 *  ("3" for a waist of 40 to 200 cm), is wrong already and says so at once.
 *  The iPhone's copy (TypedNumber.mayStillFit) replays each case's `stillFits` (US-02 AC19). */
export function mayStillFit(typed: string, min: number, max: number): boolean {
  const n = Number(typed);
  if (!/^\d+$/.test(typed) || n === 0) return false;
  for (let lo = n * 10, span = 10; lo <= max; lo *= 10, span *= 10) {
    if (lo + span - 1 >= min) return true;
  }
  return false;
}
