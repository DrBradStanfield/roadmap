// Form limits only. Keep a stored dose above the limit or with more decimals on an unrelated save.
import { asciiDigits, parseLocalisedNumber } from './parseNumber';

export const SUPPLEMENT_DOSE_MAX = 99999;
export const SUPPLEMENT_DOSE_DECIMALS = 2;
export const SUPPLEMENT_DOSE_REFUSED = `Enter a dose greater than 0 and no more than ${SUPPLEMENT_DOSE_MAX}, with up to two decimal places. This dose was not saved.`;

// Null means a cleared box.
export function isSupplementDoseAllowed(dose: number | null): boolean {
  return dose === null || (dose > 0 && dose <= SUPPLEMENT_DOSE_MAX);
}

/** Whether `written` spells `unit`, singular or plural: "1 capsule", "2 caps". */
export function isDoseUnit(written: string, unit: string | null | undefined): boolean {
  // "µg" and "ug" are mcg. Before the lower case: the Greek capital in "Μg" looks like the M of mg, so it stays refused.
  const key = (u: string) => u.replace(/^[uU\u00b5\u03bc](?=[gG])/, 'mc').toLowerCase().replace(/\.$/, '').replace(/(.)s$/, '$1').replace(/^cap$/, 'capsule');
  return !!unit && key(written) === key(unit);
}

export function isTypedSupplementDoseAllowed(text: string): boolean {
  const typed = asciiDigits(text).trim();
  if (typed === '') return true;
  const dose = parseLocalisedNumber(typed);
  const decimals = /[.,](\d*)$/.exec(typed)?.[1].length ?? 0;
  return dose !== undefined && isSupplementDoseAllowed(dose) && decimals <= SUPPLEMENT_DOSE_DECIMALS;
}
