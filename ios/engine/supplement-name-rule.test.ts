// US-06 AC31: the engine's typed add decides "same name" by health-core supplementNameKey, the rule both add sheets
// use: a stopped supplement typed again in another case restarts that row under its key and stored spelling, and an
// active one blocks the add. The engine's name check (upsert-schemas.ts) takes ASCII names only, so the sharp s and
// accent variants are pinned in input-form.test.ts and supplement-held-name.test.ts. Synthetic names.
import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-10-21T08:00:00.000Z';
const LATER = '2026-10-22T08:00:00.000Z';
const saved = (outcome: ReturnType<typeof applyEdit>): RoadmapFile => {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.file;
};

/** A record holding `name`, added and then stopped (or left active). */
function holding(name: string, status: 'active' | 'stopped'): { file: RoadmapFile; key: string } {
  const added = saved(applyEdit(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'customSupplement', name }, NOW));
  const key = added.supplements[0].supplementKey;
  if (status === 'active') return { file: added, key };
  return { file: saved(applyEdit(added, { kind: 'supplement', supplementKey: key, supplementName: name, status: 'stopped' }, NOW)), key };
}

const current = (file: RoadmapFile) => {
  const latest = new Map<string, RoadmapFile['supplements'][number]>();
  for (const row of file.supplements) latest.set(row.supplementKey, row);
  return [...latest.values()].map(({ supplementKey, supplementName, status }) => ({ supplementKey, supplementName, status }));
};

describe('a typed add names a recorded supplement by supplementNameKey (US-06 AC31)', () => {
  it.each([['Taurine', 'tAURINE'], ['Fish oil', '  FISH OIL ']])(
    'a stopped %s typed as %s restarts that row, under its key and spelling, and makes no second key', (stored, typed) => {
      const { file, key } = holding(stored, 'stopped');
      const after = saved(applyEdit(file, { kind: 'customSupplement', name: typed }, LATER));
      expect(current(after)).toEqual([{ supplementKey: key, supplementName: stored, status: 'active' }]);
    });

  it('an active name typed in another case changes nothing', () => {
    const { file } = holding('Taurine', 'active');
    expect(applyEdit(file, { kind: 'customSupplement', name: 'TAURINE' }, LATER)).toEqual({ ok: true, file });
  });
});
