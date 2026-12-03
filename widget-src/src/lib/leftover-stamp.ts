/**
 * Each piece of health data this browser keeps outside the record (a matrix
 * draft, a kept Lp(a) answer, a stored original) is stored with the erase the
 * page showed when it was written, in the same write: `{ erase, value }`
 * (US-11 AC16, root fix R4). A clear for an erase removes only what was
 * written under an older one, so what another tab wrote under that erase
 * stays, and running the clear again removes nothing more.
 */
import { eraseLater, readErase } from '@roadmap/health-core/erase-identity';

let shownErase: () => string = () => '';

/** The data layer names the erase the page shows once its record opens (roadmap-data.ts). */
export function readShownEraseFrom(read: () => string): void {
  shownErase = read;
}

/** `value` as stored: with the erase the page shows. */
export const stamped = <T>(value: T) => ({ erase: shownErase(), value });

type Entry = { erase: string | null; value: unknown };

/** A stored entry's erase and value. One stored before stamps is all value, with no erase. */
export function unstamp(entry: unknown): Entry {
  const { erase, value } = (entry ?? {}) as { erase?: unknown; value?: unknown };
  return typeof erase === 'string' && value !== undefined ? { erase, value } : { erase: null, value: entry };
}

/** A stored string's erase and value: one that is not JSON (an original's data URL from before stamps) is all value. */
export function unstampText(raw: string): Entry {
  try {
    return unstamp(JSON.parse(raw));
  } catch {
    return { erase: null, value: raw };
  }
}

/** What a clear is for: the record's erase, and the erase an entry with no
 *  readable stamp counts as written under, the one this browser last cleared
 *  for, so such an entry goes exactly when the per-browser rule cleared it
 *  ('' when none is kept: it goes). */
export interface ClearFor { erase: string; unstamped: string }

/** Whether a clear for `by` removes an entry stamped `erase`: written under an older erase. */
export function clearedBy(by: ClearFor, erase: string | null): boolean {
  return eraseLater(by.erase, erase != null && readErase(erase) ? erase : by.unstamped);
}

/** Whether an entry stamped `erase` was written under an older erase than the page shows: a clear owes it. */
export function olderThanShown(erase: string | null): boolean {
  return erase != null && readErase(erase) != null && eraseLater(shownErase(), erase);
}
