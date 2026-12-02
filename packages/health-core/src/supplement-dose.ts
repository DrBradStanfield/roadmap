// US-06 AC1b, AC25: the one supplement dose limit both forms use. A form rule,
// not a clinical limit or a file-schema rule: a stored dose above it still loads
// and is kept on an unrelated save. The iPhone's typing guard copies the number
// (TypedNumber.swift), pinned by typed-number.ts's table (US-25 AC33).

/** The largest dose a form saves, inclusive (vitamin D runs to 50,000 IU). */
export const SUPPLEMENT_DOSE_MAX = 99999;

/** Whether a form may save this dose: none (null, a cleared box), or above 0 and at most the limit. */
export function isSupplementDoseAllowed(dose: number | null): boolean {
  return dose === null || (dose > 0 && dose <= SUPPLEMENT_DOSE_MAX);
}
