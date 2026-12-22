// Dr Brad's rule requires both numbers. No write leaves a day holding one active half where it held none.
// A day's active systolic must be above its active diastolic.
import { isActive } from './blood-tests';
import { dayOf } from './merge';
import { slotKeeps } from './merge-rows';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { PRESSURE_ORDER, pressureInverted } from './validation';

// A metric named `__proto__` or `toString` must not find a half.
export const OTHER_HALF = new Map([['systolic_bp', 'diastolic_bp'], ['diastolic_bp', 'systolic_bp']]);
export const PRESSURE_ORDER_HALF = `${PRESSURE_ORDER} To change both numbers, change the bottom number first when lowering them, and the top number first when raising them.`;
export const PRESSURE_NEEDS_BOTH = 'A blood pressure needs both numbers.';

export interface PressureFault { ok: false; reason: 'out-of-range' | 'invalid-value'; message: string }

const fault = (reason: PressureFault['reason'], message: string): PressureFault => ({ ok: false, reason, message });

// A dry run of one half leaves these refusals to the pair pass.
export function isPairRefusal(message: string): boolean {
  return message === PRESSURE_ORDER_HALF || message === PRESSURE_NEEDS_BOTH;
}

// For two active rows, keep the same half as merge.
function activeHalf(file: RoadmapFile, metric: string, day: string): number | undefined {
  const on = dayOf(day);
  return file.measurements.filter((row) => row.metricType === metric && isActive(row) && dayOf(row.recordedAt ?? '') === on)
    .reduce<FileMeasurement | undefined>(slotKeeps, undefined)?.value;
}

// An already inverted pair can be fixed one half at a time.
export function pressureFault(file: RoadmapFile, metricType: string, value: number, day: string): PressureFault | null {
  const other = OTHER_HALF.get(metricType);
  if (!other) return null;
  const otherValue = activeHalf(file, other, day);
  const inverted = (own: number | undefined) => (metricType === 'systolic_bp' ? pressureInverted(own, otherValue) : pressureInverted(otherValue, own));
  return inverted(value) && !inverted(activeHalf(file, metricType, day)) ? fault('out-of-range', PRESSURE_ORDER_HALF) : null;
}

// The appended half's own slot must be free.
export function pressureAppendFault(file: RoadmapFile, metricType: string, value: number, day: string): PressureFault | null {
  const other = OTHER_HALF.get(metricType);
  if (!other) return null;
  return pressureFault(file, metricType, value, day)
    ?? (activeHalf(file, other, day) === undefined ? fault('invalid-value', PRESSURE_NEEDS_BOTH) : null);
}

type BatchRow = { kind: 'measurement'; metricType: string; value: number; recordedAt: string; correctsId?: string } | { kind: 'lab' };
type Held = (metric: string, day: string) => FileMeasurement | FileLabValue | undefined;

// Refuse every half for a day with a fault so a pair is never half saved.
// A half that would not land leaves the held value in place.
export function pressureDayFaults(rows: readonly BatchRow[], held: Held, lands: (metricType: string, value: number) => boolean): Map<string, PressureFault> {
  const landing = new Map<string, Record<string, number>>();
  for (const row of rows) {
    if (row.kind !== 'measurement' || !OTHER_HALF.has(row.metricType) || !lands(row.metricType, row.value)) continue;
    const day = dayOf(row.recordedAt);
    const holder = held(row.metricType, day);
    if (row.correctsId ? holder?.id !== row.correctsId : holder) continue;
    const pair = landing.get(day) ?? {};
    pair[row.metricType] ??= row.value;
    landing.set(day, pair);
  }
  const faults = new Map<string, PressureFault>();
  for (const [day, pair] of landing) {
    const [sys, dia] = [held('systolic_bp', day), held('diastolic_bp', day)];
    if (pressureInverted(pair.systolic_bp ?? sys?.value, pair.diastolic_bp ?? dia?.value)) faults.set(day, fault('out-of-range', PRESSURE_ORDER));
    else if (!sys && !dia && (pair.systolic_bp === undefined) !== (pair.diastolic_bp === undefined)) faults.set(day, fault('invalid-value', PRESSURE_NEEDS_BOTH));
  }
  return faults;
}
