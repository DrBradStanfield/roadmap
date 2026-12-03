// US-06 AC1b, AC25, AC26: the one supplement dose limit both forms use. A form rule,
// not a clinical limit or a file-schema rule: a stored dose above it, or with more
// decimals, still loads and is kept on an unrelated save. The iPhone's typing guard
// copies the numbers (TypedNumber.swift), pinned by typed-number.ts's table (US-25 AC33).
import { asciiDigits, parseLocalisedNumber } from './parseNumber';

/** The largest dose a form saves, inclusive (vitamin D runs to 50,000 IU). */
export const SUPPLEMENT_DOSE_MAX = 99999;
/** The most digits a form takes after the decimal mark (US-06 AC26). */
export const SUPPLEMENT_DOSE_DECIMALS = 2;
/** What a form says for any dose it refuses (US-06 AC26; words Brad 2026-12-02). */
export const SUPPLEMENT_DOSE_REFUSED = `Enter a dose greater than 0 and no more than ${SUPPLEMENT_DOSE_MAX}, with up to two decimal places. This dose was not saved.`;

/** Whether a form may save this dose: none (null, a cleared box), or above 0 and at most the limit. */
export function isSupplementDoseAllowed(dose: number | null): boolean {
  return dose === null || (dose > 0 && dose <= SUPPLEMENT_DOSE_MAX);
}

/** Whether a form may save the dose typed as `text`: nothing, or a number the rule above
 *  allows with at most SUPPLEMENT_DOSE_DECIMALS digits after the mark. Only typing is held
 *  to the decimals: a stored dose is never checked or rewritten (US-06 AC26). */
export function isTypedSupplementDoseAllowed(text: string): boolean {
  const typed = asciiDigits(text).trim();
  if (typed === '') return true;
  const dose = parseLocalisedNumber(typed);
  const decimals = /[.,](\d*)$/.exec(typed)?.[1].length ?? 0;
  return dose !== undefined && isSupplementDoseAllowed(dose) && decimals <= SUPPLEMENT_DOSE_DECIMALS;
}
