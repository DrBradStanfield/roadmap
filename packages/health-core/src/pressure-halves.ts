// Dr Brad's rule requires both numbers. No write leaves a day holding one active half where it held none.
// A day's active systolic must be above its active diastolic.
import { isActive } from './blood-tests';
import { dayOf } from './merge';
import { isImported, slotKeeps } from './merge-rows';
import { isReadableRow } from './readable-rows';
import { newId } from './record-edit-rules';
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
function activeHalfRow(rows: readonly FileMeasurement[], metric: string, day: string): FileMeasurement | undefined {
  const on = dayOf(day);
  return rows.filter((row) => row.metricType === metric && isActive(row) && dayOf(row.recordedAt ?? '') === on)
    .reduce<FileMeasurement | undefined>(slotKeeps(rows), undefined);
}

const activeHalf = (file: RoadmapFile, metric: string, day: string) => activeHalfRow(file.measurements, metric, day)?.value;

// Merge keeps the newest row of each half. Saving the other half again with the correction's
// own stamp makes the pair win or lose whole, so a day never shows halves of two readings.
// An unreadable half is left for its own repair.
export function saveOtherHalfAgain(rows: FileMeasurement[], corrected: FileMeasurement): FileMeasurement[] {
  const other = OTHER_HALF.get(corrected.metricType);
  // The partner is the one that stood beside the number before it was corrected.
  const before = rows.filter((row) => row !== corrected).map((row) => (row.id === corrected.correctsId ? { ...row, status: 'active' as const } : row));
  const held = other && activeHalfRow(before, other, corrected.recordedAt);
  if (!held || !isReadableRow('measurements', held) || (held.createdAt === corrected.createdAt && !isImported(held))) return rows;
  const again: FileMeasurement = { ...held, id: newId(), createdAt: corrected.createdAt, status: 'active', source: 'manual_correction', correctsId: held.id, externalId: null };
  return [...rows.map((row) => (row === held ? { ...row, status: 'entered-in-error' as const } : row)), again];
}

// A correction may still name the row a half had before it was saved again. Never compare stamps: this
// device's clock may be behind the one that wrote the row. The count ends a loop of links.
export function newestCopyOfHalf(rows: readonly FileMeasurement[], row: FileMeasurement, steps = 1000): FileMeasurement {
  const again = !steps || isActive(row) || !OTHER_HALF.has(row.metricType) ? undefined : rows.find((r) => r.correctsId === row.id
    && r.source === 'manual_correction' && r.value === row.value && r.comparator === row.comparator);
  return again ? newestCopyOfHalf(rows, again, steps - 1) : row;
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
