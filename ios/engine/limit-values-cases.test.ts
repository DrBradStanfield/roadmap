// US-12 AC20. Synthetic records through the same three calls as the Swift replay.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLabValue, createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { computePlan } from '../../packages/health-core/src/plan';
import { newRecord } from './my-data';
import { chatEditsJson, phoneEdit, screenJson } from './entry';

const now = '2026-10-21T08:00:00.000Z';
const date = '2026-10-01';
const row = { recordedAt: date, createdAt: now, source: 'lab_import' } as const;
function record(total = 5, hdl = 1.5, limit = '') {
  const file = newRecord(now, 'phone', 'en-NZ', 'Pacific/Auckland');
  file.schemaVersion = 5;
  Object.assign(file.profile, { sex: 'male', birthYear: 1966, birthMonth: 1, heightCm: 180 });
  file.labValues = ['total_cholesterol', 'hdl'].map((metricName, i) => ({
    ...createLabValue({ ...row, metricName, id: metricName, unit: 'mmol/L', value: i ? hdl : total,
      comparator: limit === metricName ? '>' : undefined }), core: true as const,
  }));
  return JSON.stringify(file);
}
const bound = record(5, 1.5, 'hdl');
const plans = [
  { record: record(), tile: '3.5' }, { record: bound, tile: null },
  { record: record(5, 1.5, 'total_cholesterol'), tile: null },
  { record: record(20), tile: null }, { record: record(1), tile: null },
];
const correction = (record: string, value: number, changed = false, units = '{}') =>
  ({ record, edit: JSON.stringify({ kind: 'correct', id: 'hdl', value }), units, changed });
const crp = newRecord(now, 'phone', 'en-NZ', 'Pacific/Auckland');
crp.labValues = [createLabValue({ ...row, id: 'crp', metricName: 'CRP', unit: 'mg/L', value: 1, comparator: '<' })];
const corrections = [
  { record: JSON.stringify(crp), edit: JSON.stringify({ kind: 'correct', id: 'crp', value: 1 }), units: '{}', changed: false },
  correction(record(), 1.5), correction(bound, 1.5), correction(record(5, 1.54), 1.5),
  correction(bound, 58, false, '{"hdl":"conventional"}'), correction(bound, 1.6, true),
];
const field = (field: string, value: number, unit = 'mmHg') => parseProposedEdit('propose_field_edit', { field, value, unit, date });
const bp = newRecord(now, 'phone', 'en-NZ', 'Pacific/Auckland');
bp.measurements = [
  createMeasurement({ ...row, id: 's', metricType: 'systolic_bp', value: 120, comparator: '>' }),
  createMeasurement({ ...row, id: 'd', metricType: 'diastolic_bp', value: 80, comparator: '<=' }),
];
const previews = [
  { record: bound, edits: JSON.stringify([field('hdlC', 1.6, 'mmol/L')]), replaces: '> 1.5 mmol/L' },
  { record: JSON.stringify(bp), edits: JSON.stringify([field('systolicBp', 128), field('diastolicBp', 82)]), replaces: '> 120/≤ 80 mmHg' },
];

describe('US-12 AC20 — limits on the phone', () => {
  it.each(plans)('non-HDL in both plans and the cholesterol rows (%#)', ({ record, tile }) => {
    expect(computePlan(JSON.parse(record), new Date(now)).results.nonHdlCholesterol).toBe(tile ? Number(tile) : undefined);
    const screen = JSON.parse(screenJson(record, now, 'phone'));
    expect(screen.plan.tiles.find((t: { key: string }) => t.key === 'nonHdl')?.value ?? null).toBe(tile);
    expect(screen.myData.planRows.cholesterol.includes('nonHdl')).toBe(tile !== null);
  });
  it.each(corrections)('only a changed number appends an exact correction (%#)', ({ record, edit, units, changed }) => {
    const next = JSON.parse(phoneEdit(record, edit, 0, 'si', 'nmol/L', now, 'phone', units)).record;
    if (!changed) return expect(next).toBe(record);
    const rows = (JSON.parse(next) as RoadmapFile).labValues.filter(r => r.metricName === 'hdl');
    expect(rows).toMatchObject([{ status: 'entered-in-error', comparator: '>' }, { status: 'active', value: 1.6, correctsId: 'hdl' }]);
    expect(rows[1]).not.toHaveProperty('comparator');
  });
  it.each(previews)('chat names the saved result as $replaces', ({ record, edits, replaces }) => {
    expect(JSON.parse(chatEditsJson(record, edits, now, 'phone', date)).review.lines[0].replaces).toBe(replaces);
  });
});

const table = join(__dirname, '../../packages/health-core/src/__fixtures__/limit-values-cases.json');
it('US-12 AC20 — shared cases for the Swift replay', async () => {
  await expect(JSON.stringify({ now, date, plans, corrections, previews }, null, 2) + '\n').toMatchFileSnapshot(table);
});

it('US-12 AC20 — Swift pins the shared table', () => {
  const swift = readFileSync(join(__dirname, '../HealthRoadmapTests/LimitValuesTableTests.swift'), 'utf8');
  const hash = createHash('sha256').update(readFileSync(table)).digest('hex');
  expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1]).toBe(hash);
});
