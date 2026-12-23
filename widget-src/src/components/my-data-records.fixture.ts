import type { Comparator } from '@roadmap/health-core/lab-limits';
import type { RoadmapFile } from '../../../packages/health-core/src/roadmap-file';
import { applyEdit, newRecord } from '../../../ios/engine/my-data';

// Keep the same calendar day in UTC, America/Los_Angeles and Pacific/Auckland
// so tomorrow's weight is after today in all three.
export const NOW = '2026-11-15T09:00:00.000Z';
export const at = (ago: number) => new Date(Date.parse(NOW) - ago * 86_400_000).toISOString().slice(0, 10);

export type EditIn = Parameters<typeof applyEdit>[1];
export function apply(file: RoadmapFile, edit: EditIn): RoadmapFile {
  const out = applyEdit(file, edit, NOW);
  if (!out.ok) throw new Error(`${JSON.stringify(edit)}: ${out.message}`);
  return out.file;
}
const idOf = (file: RoadmapFile, metric: string, day: string) =>
  [...file.measurements, ...file.labValues].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric && r.recordedAt.startsWith(day) && (r.status ?? 'active') === 'active')!.id;
function limit(file: RoadmapFile, metric: string, value: number, comparator: Comparator, day: string): RoadmapFile {
  const like = [...file.measurements, ...file.labValues].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric);
  if (!like) throw new Error(`no ${metric} row to copy`);
  const row = { ...like, id: `lim-${metric}-${day}`, value, recordedAt: day, comparator, correctsId: null, status: 'active' as const };
  return 'metricType' in row ? { ...file, measurements: [...file.measurements, row] } : { ...file, labValues: [...file.labValues, row] };
}

// Metric, height in cm.
export function decade(): RoadmapFile {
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

// US units.
export function sparseWoman(): RoadmapFile {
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

function noSexNoHeight(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', birthYear: 1970 } as EditIn);
  for (const [metric, v, ago] of [['weight', 82, 50], ['weight', 81, 7], ['ldl', 4.2, 30], ['apob', 1.1, 30]] as const) file = apply(file, { kind: 'add', metric, value: v, day: at(ago) });
  return file;
}

function minor(): RoadmapFile {
  let file = apply(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'male', birthYear: 2013, height: 160 } as EditIn);
  for (const [metric, v, ago] of [['weight', 55, 40], ['weight', 57, 6], ['ldl', 2.4, 6]] as const) file = apply(file, { kind: 'add', metric, value: v, day: at(ago) });
  return apply(file, { kind: 'bloodPressure', systolic: 112, diastolic: 70, day: at(6), replace: false } as EditIn);
}

export const RECORDS: Record<string, () => RoadmapFile> = {
  decade, sparseWoman, noSexNoHeight, minor, empty: () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
};
