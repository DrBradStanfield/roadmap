import { dayOf } from './merge';
import { isImported } from './merge-rows';
import { measurementValueFault } from './record-edits';
import type { FileMeasurement, RoadmapFile } from './roadmap-file';
import { pressureInverted, type MeasurementSource } from './validation';

export interface DeviceWrite {
  /** Root id of the correction chain. Blood pressure is one reading keyed by the systolic root. */
  syncId: string;
  /** HealthKit replaces a sample only when its version rises. Clocks can go back.
   *  Use chain length, summing both for blood pressure so either correction counts. */
  version: number;
  day: string;
  /** SI canonical values for one metric or both halves of a blood pressure reading. */
  values: Record<string, number>;
}

const MAX_CHAIN = 1000;
const SINGLE_METRICS = new Set(['weight', 'waist']);

export function deviceWrites(file: RoadmapFile, source: MeasurementSource): DeviceWrite[] {
  const byId = new Map(file.measurements.map((row) => [row.id, row]));
  const chainOf = (row: FileMeasurement): { root: FileMeasurement; length: number } => {
    let root = row;
    let length = 1;
    for (; root.correctsId && length < MAX_CHAIN; length++) {
      const previous = byId.get(root.correctsId);
      if (!previous) break;
      root = previous;
    }
    return { root, length };
  };

  const fromStore = (row: FileMeasurement) => isImported(row) || row.source === source;
  type Half = { row: FileMeasurement; length: number };
  const writes: DeviceWrite[] = [];
  const pressure = new Map<string, { systolic?: Half & { root: string }; diastolic?: Half }>();
  // A store-sourced half or a limit rules out the whole day’s blood pressure pair.
  const storeDays = new Set<string>();
  for (const row of file.measurements) {
    if (row.status !== 'active') continue;
    const isPressure = row.metricType === 'systolic_bp' || row.metricType === 'diastolic_bp';
    if (!SINGLE_METRICS.has(row.metricType) && !isPressure) continue;
    const { root, length } = chainOf(row);
    const day = dayOf(row.recordedAt);
    // Never write back store readings or their corrections. They would re-import as duplicates.
    // HealthKit needs exact numbers. Any comparator key, valid or not, rules out the reading.
    if (fromStore(root) || fromStore(row) || (length === MAX_CHAIN && root.correctsId) || 'comparator' in row) {
      if (isPressure) storeDays.add(day);
      continue;
    }
    // Skip bad values instead of clamping, so other apps never read fabricated numbers.
    if (measurementValueFault(row.metricType, row.value)) continue;
    if (!isPressure) {
      writes.push({ syncId: root.id, version: length, day, values: { [row.metricType]: row.value } });
      continue;
    }
    const pair = pressure.get(day) ?? {};
    if (row.metricType === 'systolic_bp') pressure.set(day, { ...pair, systolic: { row, length, root: root.id } });
    else pressure.set(day, { ...pair, diastolic: { row, length } });
  }
  for (const [day, { systolic, diastolic }] of pressure) {
    if (!systolic || !diastolic || storeDays.has(day) || pressureInverted(systolic.row.value, diastolic.row.value)) continue;
    writes.push({
      syncId: systolic.root,
      version: systolic.length + diastolic.length,
      day,
      values: { systolic_bp: systolic.row.value, diastolic_bp: diastolic.row.value },
    });
  }
  return writes;
}
