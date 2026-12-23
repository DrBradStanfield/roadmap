// The prefilled pair counts on any day and is never saved.
// Never average a reading typed before midnight into a new day's result or save.
import type { Typed } from './blood-pressure';

export type Readings = [Typed, Typed];
export type BpEntry =
  | { phase: 'prefilled'; readings: Readings }
  // Each typedOn entry is null until that reading is typed.
  | { phase: 'typed'; readings: Readings; typedOn: [string | null, string | null] };
export type BpEntryEvent = { type: 'typed'; index: 0 | 1; typed: Typed; day: string };

export const EMPTY: Typed = { sys: '', dia: '' };

export const entryFrom = (start: Typed | null): BpEntry =>
  (start ? { phase: 'prefilled', readings: [start, EMPTY] } : { phase: 'typed', readings: [EMPTY, EMPTY], typedOn: [null, null] });

export const counts = (entry: BpEntry, index: 0 | 1, today: string) => entry.phase === 'prefilled' || entry.typedOn[index] === today;

// On the first edit, never keep a half from another day beside a typed one.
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
