import type { LabSearchMatch } from './lab-extraction-units';

/** A row Add blood test can list. `key` is a core test's metric or a lab series' key, and `id` tells the two apart. */
export interface HeldTest { id: string; key: string; core: boolean; label: string; unit: string }

/** `row` is the row to add to, and `units` the one it is shown in. With none the record does not hold the test yet, and `units` are what it can be saved in, the stored unit first. */
export interface BloodTestFound { row: string | null; name: string; units: string[] }

/** One accent can be stored as one character or two. */
const fold = (name: string) => name.normalize('NFC').toLowerCase();

export const heldBloodTests = (rows: readonly HeldTest[], offersPsa: boolean): HeldTest[] => rows.filter((row) => offersPsa || !row.core || row.key !== 'psa');

/** `found` is `labSearch`'s answer for `typed`. `add` is the new test to offer, only when nothing is listed. */
export function bloodTestSearch(typed: string, held: readonly HeldTest[], found: readonly LabSearchMatch[]): { tests: BloodTestFound[]; add: string | null } {
  const name = typed.trim();
  const listed = (row: HeldTest): BloodTestFound => ({ row: row.id, name: row.label, units: [row.unit] });
  if (!name) return { tests: held.map(listed), add: null };
  // A core test matches by its metric, a catalogue test by its series key.
  const matched = found.map((match) => {
    const row = held.find((test) => test.key === match.key && test.core === (match.kind === 'core'));
    return row ? listed(row) : { row: null, name: match.name, units: match.units };
  });
  const shown = new Set(matched.map((test) => test.row));
  const named = held.filter((row) => !shown.has(row.id) && fold(row.label).includes(fold(name)));
  const tests = [...matched, ...named.map(listed)];
  return { tests, add: tests.length ? null : name };
}
