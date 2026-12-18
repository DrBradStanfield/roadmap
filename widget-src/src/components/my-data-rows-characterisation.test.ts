// US-62 AC45 (characterisation of AC8's rows, written on main's code before the shared day-readings move): what the web's
// My health rows (MyDataRows.tsx rowModels) and the iPhone engine's My data rows (packages/health-core/src/record-rows.ts
// myData) each print for the same synthetic records: ten years of values, corrections, limits, a
// half-pair blood pressure, a day after today, both sexes, no sex, a minor, no height, both unit
// systems. Both sides read what their stores hand them (currentValueRows, the web's as valueView
// rows), graded in the engine's context so the rows, not the plan, are compared. The snapshot pins
// each side as it was on main; a difference between the two is pinned, not resolved, here.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BLOOD_TEST_METRICS, METRIC_TO_FIELD, VITAL_METRICS, type ApiMeasurement } from '@roadmap/health-core/mappings';
import type { MetricType } from '@roadmap/health-core/units';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { currentValueRows, isCoreRow } from '../../../packages/health-core/src/blood-tests';
import { myData } from '../../../packages/health-core/src/record-rows';
import { derivePlanInputs } from '../../../packages/health-core/src/plan';
import { gradingOf, rowGradeContext } from '../../../packages/health-core/src/row-grade';
import { computePlan } from '../../../packages/health-core/src/plan';
import { cellUnitFor } from '../../../packages/health-core/src/record-display-units';
import { valueView } from '../storage/store-value-saves';
import { rowModels, type RowModel } from './MyDataRows';
import type { ApiLabValue } from '../lib/api-types';
import { NOW, RECORDS } from './my-data-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** One row as either side prints it, in one shape. */
type Printed = { label: string; target: string | null; day: string | null; latest: string | null; previous: string | null; unit: string; trend: number[]; trendLimits?: boolean[]; status: string | null; note: string | null };

const CORE = [...VITAL_METRICS.filter((m) => !m.endsWith('_bp')), ...BLOOD_TEST_METRICS.filter((m) => m !== 'psa' && METRIC_TO_FIELD[m])] as MetricType[];

function webRows(file: RoadmapFile): Record<string, Printed> {
  const history = currentValueRows(file).map(valueView) as ApiMeasurement[];
  // The web's grading context, as HealthTool builds it from the full plan (null where it refuses: no usable height).
  let results = null;
  try { results = computePlan(file, new Date(NOW)).results; } catch { /* no plan */ }
  const ctx = { ...rowGradeContext(gradingOf(file.profile, new Date(NOW)), results), unitOf: (m: MetricType) => cellUnitFor(file, m, {}) };
  const labs = file.labValues.filter((r) => (r.status ?? 'active') === 'active' && !isCoreRow(r)) as unknown as ApiLabValue[];
  const row = rowModels({
    ctx, labs, tiles: [], series: { egfr: [], whtr: [] }, egfrCurrent: null,
    vitals: history.filter((r) => VITAL_METRICS.includes(r.metricType)), blood: history.filter((r) => BLOOD_TEST_METRICS.includes(r.metricType)),
  });
  const print = (r: RowModel | null): Printed => ({
    label: r!.label, target: r!.target, day: r!.day, latest: r!.latest, previous: r!.previous, unit: r!.unit, trend: r!.trend,
    ...(r!.trendLimits && { trendLimits: r!.trendLimits }), status: r!.status, note: r!.note ?? null,
  });
  const seriesKeys = [...new Set(myData(file, NOW).labTests.map((r) => r.metric))];
  return Object.fromEntries([
    ...CORE.map((m) => [m, print(row({ kind: 'core', metric: m }))]),
    ['blood_pressure', print(row({ kind: 'bp' }))],
    ...seriesKeys.map((k) => [`lab:${k}`, print(row({ kind: 'lab', seriesKey: k }))]),
  ]);
}

function engineRows(file: RoadmapFile): Record<string, Printed> {
  const data = myData(file, NOW);
  return Object.fromEntries([...data.vitals, ...data.bloodTests, ...data.labTests].map((r) => [r.series ? `lab:${r.metric}` : r.metric, {
    label: r.label, target: r.target ?? null, day: r.latest?.day ?? null, latest: r.latest?.value ?? null, previous: r.previous, unit: r.unit,
    // The record rows carry no grade or note (US-77): printed as null.
    trend: r.trend, status: null, note: null,
  }]));
}

describe('My data rows, web and iPhone engine, as they print on main (US-62 AC45)', () => {
  it.each(Object.keys(RECORDS))('%s', async (name) => {
    const file = RECORDS[name]();
    await expect(JSON.stringify({ web: webRows(file), engine: engineRows(file) }, null, 1))
      .toMatchFileSnapshot(`./__snapshots__/my-data-rows-characterisation.${name}.json`);
  });
});

// US-77 AC7: on the iPhone engine a core row prints no line; a lab test prints the range its report printed, the web's
// line for that row. The web's core rows keep their lines (the snapshot above).
describe('the engine\'s rows print only a lab\'s printed range (US-77 AC7)', () => {
  it.each(Object.keys(RECORDS))('%s', (name) => {
    const file = RECORDS[name]();
    const web = webRows(file), engine = engineRows(file);
    expect(Object.keys(engine).length).toBeGreaterThan(10);
    for (const key of Object.keys(engine)) expect(engine[key].target, key).toBe(key.startsWith('lab:') ? web[key]?.target ?? null : null);
  });
});

// US-07 AC30: both clients' Blood pressure rows show the plan's reading, the newest complete one.
describe('the Blood pressure row is the plan\'s reading, on both clients (US-07 AC30)', () => {
  it.each(Object.keys(RECORDS))('%s', (name) => {
    const file = RECORDS[name]();
    const web = webRows(file).blood_pressure, engine = engineRows(file).blood_pressure;
    expect(engine).toMatchObject({ day: web.day, previous: web.previous });
    const plan = derivePlanInputs(file, new Date(NOW)).currentRows.filter((r) => r.metricType.endsWith('_bp'));
    const sys = plan.find((r) => r.metricType === 'systolic_bp'), dia = plan.find((r) => r.metricType === 'diastolic_bp');
    expect(web.day).toBe(sys ? sys.recordedAt.slice(0, 10) : null);
    expect(dia?.recordedAt.slice(0, 10)).toBe(sys?.recordedAt.slice(0, 10));
    const numbers = (text: string | null) => text?.match(/\d+(\.\d+)?/g)?.map(Number) ?? null;
    expect(numbers(web.latest)).toEqual(sys && dia ? [Math.round(sys.value), Math.round(dia.value)] : null);
    expect(numbers(engine.latest)).toEqual(numbers(web.latest));
  });
});
