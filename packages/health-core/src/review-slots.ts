import { sameLabQuantity, sameValue, type LabQuantity } from './record-edits';
import type { Comparator } from './lab-limits';

export type Quantity = { valueSI: number; comparator?: Comparator | undefined } | { lab: LabQuantity };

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
  slot: string;
  rank: 0 | 1 | 2;
  quantity: Quantity;
  /** Edited by the person: never "already saved", and never the same as another reading. */
  edited?: boolean;
  /** Unsent readings never take a slot. */
  sent: boolean;
  /** The index of the other half of this blood pressure. The two take their day together or not at all. */
  partner?: number | undefined;
  /** A higher number gives way to every lower one. Default 0. */
  yields?: number;
}

// Saved matches the record, free is empty, conflict differs from the record.
// Duplicate matches the upload winner. Hidden differs or involves an edit.
export type SlotPlace = 'saved' | 'free' | 'conflict' | 'duplicate' | 'hidden';

// Input order breaks rank ties. A match with the record must not block
// a differing reading of the same rank.
export function placeReadings(readings: readonly SlotReading[], held: (slot: string) => Quantity | undefined): SlotPlacement[] {
  const claims = new Map<string, { rank: number; index: number; heldEqual: boolean }>();
  const places: SlotPlacement[] = new Array(readings.length);
  const order = [...readings.keys()].sort((a, b) => (readings[a]!.yields ?? 0) - (readings[b]!.yields ?? 0) || readings[a]!.rank - readings[b]!.rank || a - b);
  const equalsHeld = ({ slot, quantity, edited }: SlotReading) => {
    const prev = held(slot);
    return !edited && !!prev && sameReading(quantity, prev);
  };
  for (const first of order) {
    if (places[first]) continue;
    const { rank, sent, partner } = readings[first]!;
    const whole = (partner === undefined ? [first] : [first, partner]).map((index) => ({ index, r: readings[index]!, claim: claims.get(readings[index]!.slot) }));
    const blocked = sent && whole.some(({ claim }) => claim && !(claim.rank === rank && claim.heldEqual));
    const heldEqual = whole.every(({ r }) => equalsHeld(r));
    for (const { index, r, claim } of whole) {
      if (!blocked && sent) claims.set(r.slot, { rank, index, heldEqual });
      const w = claim && readings[claim.index];
      places[index] = equalsHeld(r) ? { place: 'saved' }
        : !blocked ? { place: held(r.slot) ? 'conflict' : 'free' }
          : claim && w ? { place: !r.edited && !w.edited && sameReading(r.quantity, w.quantity) ? 'duplicate' : 'hidden', winner: claim.index }
            : { place: 'hidden' };
    }
  }
  return places;
}

export interface SlotPlacement { place: SlotPlace; winner?: number }
