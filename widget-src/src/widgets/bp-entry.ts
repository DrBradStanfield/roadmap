/**
 * The blood pressure widget's two readings as one named state (US-75 AC3, AC5), changed only through the
 * pure `transition`. BloodPressure.tsx sends each edit and draws what this holds.
 *
 * - prefilled: Reading 1 shows the record's latest pair, untouched (AC3). It counts on any day and is
 *   never saved.
 * - typed: what the person typed in each reading, and the day each was last typed on (null: not typed).
 *   Only a reading typed today counts: one typed before midnight is never averaged into a new day's
 *   result or save (Codex 1876b R5).
 *
 * The first edit leaves prefilled and clears the record's reading: a half from another day is never kept
 * beside a typed one. In Reading 1 the half not edited empties; in Reading 2, Reading 1 empties.
 */
import type { Typed } from './blood-pressure';

export type Readings = [Typed, Typed];
export type BpEntry =
  | { phase: 'prefilled'; readings: Readings }
  | { phase: 'typed'; readings: Readings; typedOn: [string | null, string | null] };
export type BpEntryEvent = { type: 'typed'; index: 0 | 1; typed: Typed; day: string };

export const EMPTY: Typed = { sys: '', dia: '' };

/** The entry as the page opens: the record's pair, shown as its boxes hold it, or nothing. */
export const entryFrom = (start: Typed | null): BpEntry =>
  (start ? { phase: 'prefilled', readings: [start, EMPTY] } : { phase: 'typed', readings: [EMPTY, EMPTY], typedOn: [null, null] });

/** Whether reading `index` counts `today`. */
export const counts = (entry: BpEntry, index: 0 | 1, today: string) => entry.phase === 'prefilled' || entry.typedOn[index] === today;

export function transition(entry: BpEntry, { index, typed, day }: BpEntryEvent): BpEntry {
  if (entry.phase === 'typed') {
    const { readings: [r0, r1], typedOn: [d0, d1] } = entry;
    return index === 0 ? { phase: 'typed', readings: [typed, r1], typedOn: [day, d1] } : { phase: 'typed', readings: [r0, typed], typedOn: [d0, day] };
  }
  if (index === 1) return { phase: 'typed', readings: [EMPTY, typed], typedOn: [null, day] };
  const [shown] = entry.readings;
  const edited = { sys: typed.sys !== shown.sys ? typed.sys : '', dia: typed.dia !== shown.dia ? typed.dia : '' };
  return { phase: 'typed', readings: [edited, entry.readings[1]], typedOn: [day, null] };
}
