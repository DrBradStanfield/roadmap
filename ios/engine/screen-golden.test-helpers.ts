import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { readRecord } from './my-data';

export const NOW = '2026-10-21T08:00:00.000Z';
export const DEVICE = 'golden_device';
const sample = JSON.parse(readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8'));

type Row = Record<string, unknown>;
const row = (id: string, metricType: string, value: number, day: string, createdAt: string, extra: Row = {}): Row => ({
  id, metricType, value, recordedAt: day, createdAt, source: 'manual', status: 'active', correctsId: null, externalId: null, ...extra,
});
const dayAt = (index: number) => new Date(Date.UTC(2026, 9, 20) - index * 86_400_000).toISOString().slice(0, 10);

/** Daily weight and paired blood pressure for `days` days back from 20 Oct 2026, a waist each week. */
function daily(days: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < days; i++) {
    const day = dayAt(i);
    const at = `${day}T07:00:00.000Z`;
    rows.push(row(`w-${i}`, 'weight', 70 + (i % 9) * 0.3, day, at));
    rows.push(row(`s-${i}`, 'systolic_bp', 115 + (i % 13), day, at));
    rows.push(row(`d-${i}`, 'diastolic_bp', 72 + (i % 7), day, at));
    if (i % 7 === 0) rows.push(row(`waist-${i}`, 'waist', 80 + (i % 5), day, at));
  }
  return rows;
}

/** The newest days' blood pressure as edits leave it: a one-half correction, a write merge set
 *  aside, a later write on the same day, and a newer day holding one half only. */
function pressureEdits(): Row[] {
  const [d0, d1, d2, d3] = [0, 1, 2, 3].map(dayAt);
  return [
    // d0: systolic only, so the newest complete reading is an older day.
    row('half-s', 'systolic_bp', 131, d0, `${d0}T07:00:00.000Z`),
    // d1: a pair, then its systolic corrected alone.
    row('p1-s', 'systolic_bp', 140, d1, `${d1}T07:00:00.000Z`, { status: 'entered-in-error' }),
    row('p1-d', 'diastolic_bp', 88, d1, `${d1}T07:00:00.000Z`),
    row('p1-s2', 'systolic_bp', 128, d1, `${d1}T09:00:00.000Z`, { correctsId: 'p1-s' }),
    // d2: a pair, and a diastolic merge set aside (no correction names it).
    row('p2-s', 'systolic_bp', 122, d2, `${d2}T07:00:00.000Z`),
    row('p2-d', 'diastolic_bp', 79, d2, `${d2}T07:00:00.000Z`),
    row('p2-lost', 'diastolic_bp', 95, d2, `${d2}T07:00:02.000Z`, { status: 'entered-in-error' }),
    // d3: two writes a minute apart, the second correcting both halves.
    row('p3-s', 'systolic_bp', 150, d3, `${d3}T07:00:00.000Z`, { status: 'entered-in-error' }),
    row('p3-d', 'diastolic_bp', 92, d3, `${d3}T07:00:00.000Z`, { status: 'entered-in-error' }),
    row('p3-s2', 'systolic_bp', 126, d3, `${d3}T07:01:00.000Z`, { correctsId: 'p3-s' }),
    row('p3-d2', 'diastolic_bp', 81, d3, `${d3}T07:01:00.000Z`, { correctsId: 'p3-d' }),
  ];
}

const withRows = (measurements: Row[], profile: Row = {}) => ({ ...sample, profile: { ...sample.profile, ...profile }, measurements: [...sample.measurements, ...measurements] });
const tenYears = withRows(daily(3650));
const tenYearsUS = withRows(daily(3650), { unitSystem: 'conventional' });
const tenYearsRead = readRecord(JSON.stringify(tenYears), NOW, DEVICE);
const erased = buildErasedFile({ stored: tenYearsRead, own: tenYearsRead, device: null, ctx: { deviceId: DEVICE, now: NOW } });
const editedTail = withRows([...daily(400).filter((r) => !/^[sd]-[0-3]$/.test(String(r.id))), ...pressureEdits()]);

export const RECORDS: Record<string, unknown> = {
  empty: { ...sample, profile: { updatedAt: sample.profile.updatedAt, lamport: 1 }, measurements: [], medications: [], screenings: [], labValues: [], supplements: [] },
  typical: sample,
  tenYears,
  tenYearsUS,
  editedTail,
  afterErase: erased,
};
export const UNITS = '{"hba1c":"conventional","ldl":"conventional","weight":"conventional"}';
