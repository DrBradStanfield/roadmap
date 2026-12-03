// US-62 AC45 (characterisation of AC8's rows, written on main's code before the shared day-readings move): what the web's
// My health rows (MyDataRows.tsx rowModels) and the iPhone engine's My data rows (ios/engine/my-data.ts
// myData) each print for the same synthetic records: ten years of values, corrections, limits, a
// half-pair blood pressure, a day after today, both sexes, no sex, a minor, no height, both unit
// systems. Both sides read what their stores hand them (currentValueRows, the web's as valueView
// rows), graded in the engine's context so the rows, not the plan, are compared. The snapshot pins
// each side as it was on main; a difference between the two is pinned, not resolved, here.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Comparator } from '@roadmap/health-core/lab-limits';
import { BLOOD_TEST_METRICS, METRIC_TO_FIELD, VITAL_METRICS, type ApiMeasurement } from '@roadmap/health-core/mappings';
import type { MetricType } from '@roadmap/health-core/units';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { currentValueRows, isCoreRow } from '../../../packages/health-core/src/blood-tests';
import { applyEdit, myData, newRecord } from '../../../ios/engine/my-data';
import { gradeContextOf, planOf } from '../../../ios/engine/my-data-forms';
import { cellUnitFor } from '../../../ios/engine/unit-choices';
import { valueView } from '../storage/store-value-saves';
import { rowModels, type RowModel } from './MyDataRows';
import type { ApiLabValue } from '../lib/api-types';

// The same calendar day, 15 Nov, in UTC, America/Los_Angeles and Pacific/Auckland (CI's zones),
// so the weight dated 16 Nov is after today in all three.
const NOW = '2026-11-15T09:00:00.000Z';
const at = (ago: number) => new Date(Date.parse(NOW) - ago * 86_400_000).toISOString().slice(0, 10);

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)); });
afterAll(() => { vi.useRealTimers(); });

type EditIn = Parameters<typeof applyEdit>[1];
function apply(file: RoadmapFile, edit: EditIn): RoadmapFile {
  const out = applyEdit(file, edit, NOW);
  if (!out.ok) throw new Error(`${JSON.stringify(edit)}: ${out.message}`);
  return out.file;
}
const idOf = (file: RoadmapFile, metric: string, day: string) =>
  [...file.measurements, ...file.labValues].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric && r.recordedAt.startsWith(day) && (r.status ?? 'active') === 'active')!.id;
/** A row printed as a limit, pushed as an import would leave it (the app's adds take no comparator). */
function limit(file: RoadmapFile, metric: string, value: number, comparator: Comparator, day: string): RoadmapFile {
  const like = [...file.measurements, ...file.labValues].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric);
  if (!like) throw new Error(`no ${metric} row to copy`);
  const row = { ...like, id: `lim-${metric}-${day}`, value, recordedAt: day, comparator, correctsId: null, status: 'active' as const };
  return 'metricType' in row ? { ...file, measurements: [...file.measurements, row] } : { ...file, labValues: [...file.labValues, row] };
}

/** A man, metric, 180 cm: ten years of monthly weight and blood pressure, quarterly LDL and HbA1c,
 *  a recent month of weights, the newest weight corrected, an LDL limit, a half-pair newest
 *  pressure, a weight dated after today, and an extra lab test with a limit. */
function decade(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'male', birthYear: 1965, height: 180 } as EditIn);
  for (let m = 120; m >= 2; m--) {
    file = apply(file, { kind: 'add', metric: 'weight', value: 90 - m / 10, day: at(m * 30) });
    file = apply(file, { kind: 'bloodPressure', systolic: 120 + (m % 9), diastolic: 75 + (m % 5), day: at(m * 30 + 1), replace: false } as EditIn);
    if (m % 3 === 0) {
      file = apply(file, { kind: 'add', metric: 'ldl', value: 2 + (m % 7) / 10, day: at(m * 30 + 2) });
      file = apply(file, { kind: 'add', metric: 'hba1c', value: 36 + (m % 6), day: at(m * 30 + 3) });
    }
  }
  for (const ago of [20, 12, 6, 3]) file = apply(file, { kind: 'add', metric: 'weight', value: 80 + ago / 4, day: at(ago) });
  file = apply(file, { kind: 'correct', id: idOf(file, 'weight', at(3)), value: 79.2 });
  file = apply(file, { kind: 'bloodPressure', systolic: 131, diastolic: 84, day: at(5), replace: false } as EditIn);
  file = apply(file, { kind: 'bloodPressure', systolic: 127, diastolic: 80, day: at(15), replace: false } as EditIn);
  file = { ...file, measurements: [...file.measurements, { ...file.measurements.find((r) => r.metricType === 'systolic_bp')!, id: 'half-sys', value: 138, recordedAt: at(1) }] };
  file = limit(file, 'ldl', 1.5, '<', at(10));
  file = apply(file, { kind: 'add', metric: 'waist', value: 95, day: at(400) });
  file = apply(file, { kind: 'add', metric: 'waist', value: 92, day: at(8) });
  file = apply(file, { kind: 'correct', id: idOf(file, 'waist', at(8)), value: 93 });
  file = { ...file, measurements: [...file.measurements, { ...file.measurements.find((r) => r.metricType === 'weight')!, id: 'future-w', value: 78, recordedAt: at(-1) }] };
  file = apply(file, { kind: 'labAddName', name: 'Vitamin D', value: 60, unit: 'nmol/L', day: at(200) } as EditIn);
  file = apply(file, { kind: 'labAddName', name: 'Vitamin D', value: 75, unit: 'nmol/L', day: at(40) } as EditIn);
  file = limit(file, file.labValues.at(-1)!.metricName, 30, '<', at(9));
  return file;
}

/** A woman in US units, a few values each, a pressure whose bottom half is a limit. */
function sparseWoman(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-US', 'America/New_York'), { kind: 'profile', sex: 'female', birthYear: 1980, height: 65 } as EditIn);
  for (const [metric, a, b] of [['weight', 70, 68], ['ldl', 3.1, 2.8], ['hdl', 1.4, 1.5], ['triglycerides', 1.2, 1.0], ['lpa', 40, 45]] as const) {
    file = apply(file, { kind: 'add', metric, value: a, day: at(90) });
    file = apply(file, { kind: 'add', metric, value: b, day: at(4) });
  }
  file = apply(file, { kind: 'bloodPressure', systolic: 118, diastolic: 72, day: at(60), replace: false } as EditIn);
  file = apply(file, { kind: 'bloodPressure', systolic: 122, diastolic: 74, day: at(2), replace: false } as EditIn);
  file = apply(file, { kind: 'bloodPressure', systolic: 119, diastolic: 73, day: at(1), replace: false } as EditIn);
  return { ...file, measurements: file.measurements.map((r) => (r.metricType === 'diastolic_bp' && r.recordedAt.startsWith(at(1)) ? { ...r, comparator: '<' as const } : r)) };
}

/** No sex and no height: no plan, nothing to grade a weight by. */
function noSexNoHeight(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', birthYear: 1970 } as EditIn);
  for (const [metric, v, ago] of [['weight', 82, 50], ['weight', 81, 7], ['ldl', 4.2, 30], ['apob', 1.1, 30]] as const) file = apply(file, { kind: 'add', metric, value: v, day: at(ago) });
  return file;
}

/** A known minor: no adult lines. */
function minor(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'male', birthYear: 2013, height: 160 } as EditIn);
  for (const [metric, v, ago] of [['weight', 55, 40], ['weight', 57, 6], ['ldl', 2.4, 6]] as const) file = apply(file, { kind: 'add', metric, value: v, day: at(ago) });
  return apply(file, { kind: 'bloodPressure', systolic: 112, diastolic: 70, day: at(6), replace: false } as EditIn);
}

const RECORDS: Record<string, () => RoadmapFile> = {
  decade, sparseWoman, noSexNoHeight, minor, empty: () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
};

/** One row as either side prints it, in one shape. */
type Printed = { label: string; target: string | null; day: string | null; latest: string | null; previous: string | null; unit: string; trend: number[]; trendLimits?: boolean[]; status: string | null; note: string | null };

const CORE = [...VITAL_METRICS.filter((m) => !m.endsWith('_bp')), ...BLOOD_TEST_METRICS.filter((m) => m !== 'psa' && METRIC_TO_FIELD[m])] as MetricType[];

function webRows(file: RoadmapFile): Record<string, Printed> {
  const history = currentValueRows(file).map(valueView) as ApiMeasurement[];
  const ctx = { ...gradeContextOf(file, NOW, planOf(file, NOW, {})), unitOf: (m: MetricType) => cellUnitFor(file, m, {}) };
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
    label: r.label, target: r.target, day: r.latest?.day ?? null, latest: r.latest?.value ?? null, previous: r.previous, unit: r.unit,
    trend: r.trend, status: r.status, note: r.note,
  }]));
}

describe('My data rows, web and iPhone engine, as they print on main (US-62 AC45)', () => {
  it.each(Object.keys(RECORDS))('%s', async (name) => {
    const file = RECORDS[name]();
    await expect(JSON.stringify({ web: webRows(file), engine: engineRows(file) }, null, 1))
      .toMatchFileSnapshot(`./__snapshots__/my-data-rows-characterisation.${name}.json`);
  });
});
