// Never let a re-sync undo a person's correction. Across devices the merge holds the same rule.
import { isActive } from './blood-tests';
import { fieldWrittenAt, fillFields, mergeFields } from './merge-fields';
import { inactivePressureCopies, pressureKey, slotKeeps } from './merge-rows';
import { isBpCrisis } from './units';
import { isBloodTestKey } from './core-rows';
import { isCalendarDay } from './measurement-history';
import { measurementValueFault, newId, stampUpdatedAt } from './record-edits';
import { stampInstant } from './record-time';
import { slotKey } from './record-edit-rules';
import { createMeasurement, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { healthInputSchema, type DeviceSource, METRIC_TYPES, pressureInverted } from './validation';

export interface DeviceSample {
  /** The store's own id for the reading (a HealthKit sample UUID). */
  externalId: string;
  // A vital or profile height. Blood tests belong in labValues.
  metricType: string;
  /** SI canonical: kg, cm, mmHg. */
  value: number;
  // Use the real instant with the UTC offset where measured. Its date is the slot day.
  // Labelling local time Z can put the reading on the wrong day.
  measuredAt: string;
  /** Shared by the two halves of one blood pressure: they land together or not at all. */
  pairId?: string;
}

// The iPhone's Settings say this rule (US-25 AC13j).
export const TYPED_VALUE_KEPT = 'A value you typed is kept, unless Apple Health has a very high blood pressure for that day.';

export interface DeviceImportResult {
  /** The record with the readings in; the SAME object when nothing changed. */
  file: RoadmapFile;
  /** Rows that filled an empty day. */
  added: number;
  /** Rows that took a day over from an earlier reading of the store, or from another source's value. */
  replaced: number;
  heightSet: boolean;
  // A skipped pair counts both halves.
  skipped: {
    /** Already in the record. */
    known: number;
    // A different source holds the slot, or the profile height cannot be filled.
    held: number;
    // The slot already holds an equal or later reading from the same store.
    earlier: number;
    // Includes unreadable times and instants beyond the clock skew allowance.
    invalid: number;
  };
}

const MEASURED_AT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const CLOCK_SKEW_MS = 5 * 60_000;

// Compare instants. Where the reading was taken it may already be the phone's tomorrow.
export function recordedAtOf(measuredAt: unknown, now: string): string | null {
  if (typeof measuredAt !== 'string') return null;
  const parts = MEASURED_AT.exec(measuredAt);
  const at = parts ? Date.parse(measuredAt) : Number.NaN;
  if (!parts || Number.isNaN(at) || at > Date.parse(now) + CLOCK_SKEW_MS) return null;
  const [, day, time, offset] = parts;
  return isCalendarDay(day) ? `${day}T${time}.000${offset}` : null;
}

function heightFault(value: number): boolean {
  return !Number.isFinite(value) || !healthInputSchema.shape.heightCm.safeParse(value).success;
}

// Half a pair could put two values never measured together into the plan as one reading.
function readingsOf(samples: DeviceSample[]): DeviceSample[][] {
  const pairs = new Map<string, DeviceSample[]>();
  const readings: DeviceSample[][] = [];
  for (const sample of samples) {
    if (typeof sample.pairId !== 'string') { readings.push([sample]); continue; }
    const pair = pairs.get(sample.pairId);
    if (pair) { pair.push(sample); continue; }
    const fresh = [sample];
    pairs.set(sample.pairId, fresh);
    readings.push(fresh);
  }
  const at = (reading: DeviceSample[]) => Date.parse(reading[0].measuredAt) || 0;
  return readings.sort((a, b) => at(a) - at(b));
}

// The record is append-only. Never pass in deletions from the store.
export function importDeviceSamples(
  file: RoadmapFile,
  samples: DeviceSample[],
  options: { now: string; source: DeviceSource },
): DeviceImportResult {
  const { now, source } = options;
  const result: DeviceImportResult = {
    file, added: 0, replaced: 0, heightSet: false, skipped: { known: 0, held: 0, earlier: 0, invalid: 0 },
  };
  // Include entered-in-error rows. A corrected sample must never come back.
  const known = new Set(file.measurements.flatMap((row) => (row.source === source && row.externalId ? [row.externalId] : [])));
  const copies = inactivePressureCopies(file.measurements);
  const measurements = [...file.measurements];
  const activeAt = new Map<string, number>();
  // For two active rows in one slot, use the one merge keeps.
  const keeps = slotKeeps(measurements);
  measurements.forEach((row, i) => { const key = slotKey('measurement', row.metricType, row.recordedAt); if (isActive(row) && keeps(measurements[activeAt.get(key) ?? -1], row) === row) activeAt.set(key, i); });
  let height: DeviceSample | null = null;

  for (const reading of readingsOf(samples)) {
    const skip = (why: keyof DeviceImportResult['skipped']) => { result.skipped[why] += reading.length; };
    if (reading.some((sample) => known.has(sample.externalId))) { skip('known'); continue; }
    const times = reading.map((sample) => recordedAtOf(sample.measuredAt, now));
    if (times.some((time) => time === null) || reading.some((sample) => typeof sample.externalId !== 'string' || !sample.externalId)) {
      skip('invalid');
      continue;
    }

    if (reading.length === 1 && reading[0].metricType === 'height') {
      if (heightFault(reading[0].value)) skip('invalid');
      else height = reading[0];
      continue;
    }
    // Health may show only the half the person allowed. Never import a lone half.
    const halves = reading.map((sample) => sample.metricType).sort().join();
    if ((typeof reading[0].pairId === 'string' || reading[0].metricType.endsWith('_bp')) && halves !== 'diastolic_bp,systolic_bp') { skip('invalid'); continue; }
    // Halves on different days would land as two lone halves.
    if (new Set(times.map((time) => (time as string).slice(0, 10))).size > 1) { skip('invalid'); continue; }
    if (reading.some((sample) => !(METRIC_TYPES as readonly string[]).includes(sample.metricType) || isBloodTestKey(sample.metricType)
      || measurementValueFault(sample.metricType, sample.value))) {
      skip('invalid');
      continue;
    }

    const places = reading.map((sample, i) => {
      const recordedAt = times[i] as string;
      const key = slotKey('measurement', sample.metricType, recordedAt);
      const heldAt = activeAt.get(key);
      return { sample, recordedAt, key, heldAt, held: heldAt === undefined ? undefined : measurements[heldAt] };
    });
    const leaves = (metric: string) => places.find(({ sample }) => sample.metricType === metric)?.sample.value
      ?? measurements[activeAt.get(slotKey('measurement', metric, places[0].recordedAt)) ?? -1]?.value;
    const pressure = places.some(({ sample }) => sample.metricType.endsWith('_bp'));
    if (pressure && pressureInverted(leaves('systolic_bp'), leaves('diastolic_bp'))) { skip('invalid'); continue; }
    if (pressure && copies.has(pressureKey(source, places[0].recordedAt, leaves('systolic_bp')!, leaves('diastolic_bp')!))) {
      skip('known');
      continue;
    }
    // A crisis-range pair stands above another source's value, as in the merge. A corrected one is known by its id.
    const crisis = pressure && isBpCrisis(leaves('systolic_bp') as number, leaves('diastolic_bp') as number);
    if (!crisis && places.some(({ held }) => held && held.source !== source)) { skip('held'); continue; }
    if (places.some(({ held, recordedAt }) => held?.source === source && Date.parse(held.recordedAt) >= Date.parse(recordedAt))) { skip('earlier'); continue; }

    const retired: FileMeasurement[] = [];
    for (const { sample, recordedAt, key, heldAt, held } of places) {
      const row: FileMeasurement = createMeasurement({
        id: newId(), metricType: sample.metricType, value: sample.value, recordedAt, createdAt: now,
        source, externalId: sample.externalId, ...(held?.source === source ? { correctsId: held.id } : null),
      });
      if (held && heldAt !== undefined) {
        measurements[heldAt] = { ...held, status: 'entered-in-error' };
        retired.push(measurements[heldAt]);
        result.replaced++;
      } else {
        result.added++;
      }
      activeAt.set(key, measurements.length);
      measurements.push(row);
      known.add(sample.externalId);
    }
    if (pressure && retired.length) inactivePressureCopies(retired, copies);
  }

  if (result.added + result.replaced > 0) {
    result.file = stampUpdatedAt({ ...file, measurements }, now);
  }
  if (height) {
    // A cleared height is a stamped null. Only a reading measured after the clear can fill it.
    const held = file.profile.heightCm as number | null | undefined;
    const clearedAt = held === null ? fieldWrittenAt(file.profile, 'heightCm') : undefined;
    if (held === undefined || (clearedAt !== undefined && Date.parse(height.measuredAt) > stampInstant(clearedAt))) {
      // Give every field its own clock first. An object clock ahead of them would count for this height too.
      const own = mergeFields(file.profile, file.profile);
      const profile = fillFields(own.fieldStamps ? own : { ...own, lamport: 0, updatedAt: new Date(0).toISOString() }, { heightCm: height.value });
      result.file = stampUpdatedAt({ ...result.file, profile }, now);
      result.heightSet = true;
    } else {
      result.skipped.held++;
    }
  }
  return result;
}
