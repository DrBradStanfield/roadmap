import { rawDose } from '../../../packages/health-core/src/mappings';
import { displayedRows } from './record-rows.fixture';
import { subjectKey } from '../lib/my-data-rows';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { myData } from '../../../packages/health-core/src/record-rows';
import { derivePlanInputs } from '../../../packages/health-core/src/plan';
import { NOW, RECORDS } from './my-data-records.fixture';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

/** One row as either side prints it, in one shape. */
type Printed = { label: string; target: string | null; day: string | null; latest: string | null; previous: string | null; unit: string; trend: number[]; trendLimits?: boolean[]; status: string | null; note: string | null };

function webRows(file: RoadmapFile): Record<string, Printed> {
  const rows = Object.values(displayedRows(file, NOW)).flat();
  return Object.fromEntries(rows.filter(r => !r.key).map(r => [
    r.subject.kind === 'bp' ? 'blood_pressure' : subjectKey(r.subject),
    { label: r.label, target: r.subject.kind === 'lab' ? r.detail : null, day: r.day, latest: r.latest,
      unit: r.unit, trend: r.trend, previous: r.previous, status: null, note: null },
  ]));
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
    const web = webRows(file);
    const engine = engineRows(file);
    expect(Object.keys(web).length).toBeGreaterThan(10);
    for (const key of Object.keys(web)) expect(web[key], key).toEqual(engine[key]);
  });
});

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
    const plan = derivePlanInputs(file, rawDose, new Date(NOW)).currentRows.filter((r) => r.metricType.endsWith('_bp'));
    const sys = plan.find((r) => r.metricType === 'systolic_bp'), dia = plan.find((r) => r.metricType === 'diastolic_bp');
    expect(web.day).toBe(sys ? sys.recordedAt.slice(0, 10) : null);
    expect(dia?.recordedAt.slice(0, 10)).toBe(sys?.recordedAt.slice(0, 10));
    const numbers = (text: string | null) => text?.match(/\d+(\.\d+)?/g)?.map(Number) ?? null;
    expect(numbers(web.latest)).toEqual(sys && dia ? [Math.round(sys.value), Math.round(dia.value)] : null);
    expect(numbers(engine.latest)).toEqual(numbers(web.latest));
  });
});
