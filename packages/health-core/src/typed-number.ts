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
