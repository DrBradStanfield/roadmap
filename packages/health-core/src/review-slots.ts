import { sameLabQuantity, sameValue, type LabQuantity } from './record-edits';
import type { Comparator } from './lab-limits';

export type Quantity = { valueSI: number; comparator?: Comparator } | { lab: LabQuantity };

// Rounded display can hide a real difference. A limit and an exact value of one number are two results.
export function sameReading(a: Quantity, b: Quantity): boolean {
  if ('valueSI' in a && 'valueSI' in b) return sameValue(a.valueSI, b.valueSI) && a.comparator === b.comparator;
  return 'lab' in a && 'lab' in b && sameLabQuantity(a.lab, b.lab);
}

// Rank 0 is the report's own reading, 1 a dated previous column, 2 an undated one.
export function readingRank(recordedAt: string | undefined, undated: string): 0 | 1 | 2 {
  return !recordedAt ? 0 : recordedAt === undated ? 2 : 1;
}

export interface SlotReading {
  // The (test, day) slot as the write keys it.
  slot: string;
  rank: 0 | 1 | 2;
  quantity: Quantity;
  /** Edited by the person: never "already saved", and never the same as another reading. */
  edited?: boolean;
  /** Save sends it (ticked, not cleared). An unsent reading never takes a slot. */
  sent: boolean;
}

// Saved matches the record, free is empty, conflict differs from the record.
// Duplicate matches the upload winner. Hidden differs or involves an edit.
export type SlotPlace = 'saved' | 'free' | 'conflict' | 'duplicate' | 'hidden';

// Input order breaks rank ties. A match with the record must not block
// a differing reading of the same rank.
export function placeReadings(readings: readonly SlotReading[], held: (slot: string) => Quantity | undefined): SlotPlacement[] {
  const claims = new Map<string, { rank: number; index: number; heldEqual: boolean }>();
  const places: SlotPlacement[] = new Array(readings.length);
  const order = readings.map((_, i) => i).sort((i, j) => readings[i].rank - readings[j].rank || i - j);
  for (const i of order) {
    const r = readings[i];
    const prev = held(r.slot);
    const equalHeld = !r.edited && !!prev && sameReading(r.quantity, prev);
    const winner = claims.get(r.slot);
    const blocked = r.sent && !!winner && !(winner.rank === r.rank && winner.heldEqual);
    if (!blocked && r.sent) claims.set(r.slot, { rank: r.rank, index: i, heldEqual: equalHeld });
    const w = winner && readings[winner.index];
    places[i] = equalHeld ? { place: 'saved' }
      : blocked && w ? { place: !r.edited && !w.edited && sameReading(r.quantity, w.quantity) ? 'duplicate' : 'hidden', winner: winner!.index }
        : { place: prev ? 'conflict' : 'free' };
  }
  return places;
}

// winner is the input index of the reading that took the slot.
export interface SlotPlacement { place: SlotPlace; winner?: number }
