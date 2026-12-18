/**
 * Blood pressure's two write rules, for one half and for a batch. A day's
 * active systolic is above its active diastolic (US-02 AC8). A reading is
 * saved as both numbers (US-02 AC16, Brad 2026-12-04): no write leaves a day
 * holding one active half where it held none. A day already broken (a pair
 * saved inverted, a lone half saved before the rule, a merge of two devices'
 * corrections) is not refused for staying so, so it can be fixed one half at
 * a time. record-edits.ts imports this, so this imports nothing from it.
 */
import { isActive } from './blood-tests';
import { dayOf } from './merge';
import { slotKeeps } from './merge-rows';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { PRESSURE_ORDER, pressureInverted } from './validation';

/** A Map, not an object: a metric named `__proto__` or `toString` must not find a half. */
export const OTHER_HALF = new Map([['systolic_bp', 'diastolic_bp'], ['diastolic_bp', 'systolic_bp']]);
/** A one-half refusal says how to change both numbers without passing through an inverted pair. */
export const PRESSURE_ORDER_HALF = `${PRESSURE_ORDER} To change both numbers, change the bottom number first when lowering them, and the top number first when raising them.`;
/** The iPhone sheet's words (ios/engine/blood-pressure.ts), approved for every door (Brad 2026-12-04). */
export const PRESSURE_NEEDS_BOTH = 'A blood pressure needs both numbers.';

/** A refusal shared by record-edits and record-edits-bulk (`EditRejection`, `MeasurementRefusal`). */
export interface PressureFault { ok: false; reason: 'out-of-range' | 'invalid-value'; message: string }

const fault = (reason: PressureFault['reason'], message: string): PressureFault => ({ ok: false, reason, message });

/** A refusal that judges a half by its pair: a dry run of one half leaves it to the pair pass. */
export function isPairRefusal(message: string): boolean {
  return message === PRESSURE_ORDER_HALF || message === PRESSURE_NEEDS_BOTH;
}

/** The day's active half: `findActiveInSlot`'s answer for a blood pressure slot, two active rows read as merge keeps them. */
function activeHalf(file: RoadmapFile, metric: string, day: string): number | undefined {
  const on = dayOf(day);
  return file.measurements.filter((row) => row.metricType === metric && isActive(row) && dayOf(row.recordedAt ?? '') === on)
    .reduce<FileMeasurement | undefined>(slotKeeps, undefined)?.value;
}

/** US-02 AC8 for one half written on `day`: refused when it would leave the day's active pair inverted. */
export function pressureFault(file: RoadmapFile, metricType: string, value: number, day: string): PressureFault | null {
  const other = OTHER_HALF.get(metricType);
  if (!other) return null;
  const otherValue = activeHalf(file, other, day);
  const inverted = (own: number | undefined) => (metricType === 'systolic_bp' ? pressureInverted(own, otherValue) : pressureInverted(otherValue, own));
  return inverted(value) && !inverted(activeHalf(file, metricType, day)) ? fault('out-of-range', PRESSURE_ORDER_HALF) : null;
}

/**
 * Both rules for one half appended on `day`, its own slot free: the order,
 * then the pair. A half that completes the day's pair is welcome; one on a
 * day holding no other half is refused (US-02 AC16).
 */
export function pressureAppendFault(file: RoadmapFile, metricType: string, value: number, day: string): PressureFault | null {
  const other = OTHER_HALF.get(metricType);
  if (!other) return null;
  return pressureFault(file, metricType, value, day)
    ?? (activeHalf(file, other, day) === undefined ? fault('invalid-value', PRESSURE_NEEDS_BOTH) : null);
}

/** The parts of a batch row this reads (record-edits-bulk's `BulkRow`, by shape). */
type BatchRow = { kind: 'measurement'; metricType: string; value: number; recordedAt: string; correctsId?: string } | { kind: 'lab' };
type Held = (metric: string, day: string) => FileMeasurement | FileLabValue | undefined;

/**
 * Both rules for a batch, by day: each day whose blood pressure the batch
 * would leave inverted (US-02 AC8), or holding one half where it held none
 * (US-02 AC16), judged on the pair it leaves (a half it writes, else the half
 * the record holds), with why. Every half the batch has for such a day is
 * refused, so a pair is never half saved; other days are untouched. A half
 * that would not land (`lands` refuses its number, its slot taken, or a stale
 * `correctsId`) leaves the held value in place.
 */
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
