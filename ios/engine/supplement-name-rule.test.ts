// US-06 AC31: the engine's typed add decides "same name" by health-core supplementNameKey, the rule both add sheets
// use. A stopped supplement typed again in another case, with SS for its sharp s, or with its accent typed the other
// way restarts that row under its key and stored spelling, with no second key; an active one blocks the add. The
// stored names here hold characters the engine's own name check refuses, so they are added as the web form adds them.
// Synthetic names.
import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { customSupplementAdd } from '../../packages/health-core/src/input-form';
import { upsertSupplement } from '../../packages/health-core/src/state-edits';

const NOW = '2026-10-21T08:00:00.000Z';
const LATER = '2026-10-22T08:00:00.000Z';
const saved = (outcome: ReturnType<typeof applyEdit>): RoadmapFile => {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.file;
};

/** A record holding `name`, added as the web form adds it, then stopped with the row's own edit (or left active). */
function holding(name: string, status: 'active' | 'stopped'): { file: RoadmapFile; key: string } {
  const empty = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
  const added = upsertSupplement(empty, { ...customSupplementAdd(name, empty.supplements), doseValue: null, doseUnit: null, status: 'active' }, NOW).file;
  const key = added.supplements[0].supplementKey;
  if (status === 'active') return { file: added, key };
  const edit = { kind: 'supplement' as const, supplementKey: key, supplementName: name, doseValue: null, doseUnit: null, status: 'stopped' };
  return { file: saved(applyEdit(added, edit, NOW)), key };
}

const current = (file: RoadmapFile) => {
  const latest = new Map<string, RoadmapFile['supplements'][number]>();
  for (const row of file.supplements) latest.set(row.supplementKey, row);
  return [...latest.values()].map(({ supplementKey, supplementName, status }) => ({ supplementKey, supplementName, status }));
};

describe('a typed add names a recorded supplement by supplementNameKey (US-06 AC31)', () => {
  it.each([
    ['Straße Tonic', 'STRASSE TONIC'],
    ['Crème', 'Crème'],
    ['Crème', 'CRÈME'],
    ['Taurine', 'tAURINE'],
  ])('a stopped %s typed as %s restarts that row, under its key and spelling, and makes no second key', (stored, typed) => {
    const { file, key } = holding(stored, 'stopped');
    const after = saved(applyEdit(file, { kind: 'customSupplement', name: typed }, LATER));
    expect(current(after)).toEqual([{ supplementKey: key, supplementName: stored, status: 'active' }]);
  });

  it.each([
    ['Straße Tonic', 'STRASSE TONIC'],
    ['Crème', 'crème'],
    ['Taurine', 'TAURINE'],
  ])('an active %s typed as %s changes nothing', (stored, typed) => {
    const { file } = holding(stored, 'active');
    expect(applyEdit(file, { kind: 'customSupplement', name: typed }, LATER)).toEqual({ ok: true, file });
  });
});
