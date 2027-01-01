// US-80 AC31: a tick on a suggested supplement brings back the entry it stood for, in the record itself.
import { describe, expect, it } from 'vitest';
import { buildErasedFile } from '../src/erase';
import { customSupplementAdd } from '../src/input-form';
import { mergeFiles } from '../src/merge';
import { createEmptyFile, type RoadmapFile } from '../src/roadmap-file';
import { upsertSupplement } from '../src/state-edits';
import { genericRow, shownSupplements, tickSave } from '../src/supplement-list';
import type { Suggestion } from '../src/types';

const card: Suggestion = { id: 'supplement-omega3', category: 'supplements', priority: 'info', title: 'Omega-3', description: 'Words.' };
const MENU = { rows: [genericRow('omega3', card)], exclusive: null, group: null, lines: [], fdaLine: null };
const CHOICES = [{ key: 'omega3', name: 'Omega-3 (EPA/DHA)', dose: null, unit: 'mg' }];
const at = (hour: number) => `2026-10-21T0${hour}:00:00.000Z`;
const listed = (file: RoadmapFile) => shownSupplements(MENU, file.supplements);

function tick(file: RoadmapFile, now: string): RoadmapFile {
  const [row] = listed(file).rows;
  expect(row.ticked).toBe(false);
  const stopped = file.supplements.filter((s) => s.status === 'stopped').map((s) => ({ key: s.supplementKey, name: s.supplementName, dose: s.doseValue, unit: s.doseUnit }));
  const { key, name, dose, unit } = tickSave(row, { stopped, choices: CHOICES });
  return upsertSupplement(file, { supplementKey: key, supplementName: name, doseValue: dose, doseUnit: unit, status: 'active' }, now).file;
}
function untick(file: RoadmapFile, now: string): RoadmapFile {
  const held = file.supplements.find((s) => s.supplementKey === listed(file).rows[0].savedKey)!;
  return upsertSupplement(file, { ...held, status: 'stopped' }, now).file;
}
const typed = upsertSupplement(createEmptyFile({ deviceId: 'phone', now: at(1) }),
  { ...customSupplementAdd('Omega-3', []), doseValue: 1000, doseUnit: 'mg', status: 'active' }, at(1)).file;
const stopped = untick(typed, at(2));
const rows = (file: RoadmapFile) => file.supplements.map((s) => [s.supplementKey, s.doseValue, s.doseUnit, s.status]);
const merged = (a: RoadmapFile, b: RoadmapFile) => [mergeFiles(a, b, { deviceId: 'x', now: at(5) }), mergeFiles(b, a, { deviceId: 'x', now: at(5) })];

describe('US-80 AC31: a typed supplement ticked again', () => {
  it('comes back as the same entry with its dose, its history added to', () => {
    const again = tick(stopped, at(3));
    expect(rows(again)).toEqual([['custom_omega_3', 1000, 'mg', 'active']]);
    expect([again.supplements[0].id, again.supplements[0].startedAt]).toEqual([typed.supplements[0].id, typed.supplements[0].startedAt]);
    expect(again.supplementHistory.map((h) => h.changeType)).toEqual(['started', 'stopped', 'started']);
    expect(again.supplementHistory.slice(0, 2)).toEqual(stopped.supplementHistory);
    expect([listed(again).rows[0].ticked, listed(again).others]).toEqual([true, []]);
  });

  it('ticked on two devices at once, is one entry with its dose on both', () => {
    for (const file of merged(tick(stopped, at(3)), tick(stopped, at(4)))) {
      expect(rows(file)).toEqual([['custom_omega_3', 1000, 'mg', 'active']]);
    }
  });

  it('two entries stopped at one instant: each device picks the same one', () => {
    const two = { ...stopped, supplements: [...stopped.supplements, { ...stopped.supplements[0], id: 'two', supplementKey: 'custom_omega_3_2', doseValue: 500 }] };
    const other = { ...two, supplements: [...two.supplements].reverse() };
    expect([two, other].map((file) => listed(file).rows[0].stoppedKey)).toEqual(['custom_omega_3', 'custom_omega_3']);
  });

  it('after an erase it starts new, and an erase elsewhere keeps the entry erased', () => {
    const erased = buildErasedFile({ stored: stopped, own: stopped, device: null, ctx: { deviceId: 'web', now: at(3) } });
    expect(rows(tick(erased, at(4)))).toEqual([['omega3', null, 'mg', 'active']]);
    for (const file of merged(tick(stopped, at(4)), erased)) expect(rows(file)).toEqual([]);
  });

  it('an entry taken now names no stopped one, and a product row brings back only its own', () => {
    const both = upsertSupplement(typed, { supplementKey: 'custom_omega_3_2', supplementName: 'omega-3', doseValue: 500, doseUnit: 'mg', status: 'stopped' }, at(2)).file;
    expect(listed(both).rows[0]).toMatchObject({ ticked: true, savedKey: 'custom_omega_3' });
    expect(listed(both).rows[0].stoppedKey).toBeUndefined();
    const product = { ...genericRow('product_x', card), product: {} as never };
    expect(shownSupplements({ ...MENU, rows: [product] }, stopped.supplements).rows[0].stoppedKey).toBeUndefined();
  });
});
