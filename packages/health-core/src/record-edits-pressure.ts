/**
 * A blood pressure written as one reading: both halves on one day, or neither
 * (US-02 AC16, Brad 2026-12-04). A single append refuses a half on a day that
 * holds no other half (pressure-halves.ts); this is the door that writes a
 * new reading whole. Each half first meets the single append's own checks,
 * so a refusal reads as it always has; a day that held neither half then
 * takes both rows through `bulkAppendValues`, whose batch rule sees them land
 * together.
 */
import { appendMeasurement, type AppendMeasurementRequest, type EditRejection, resolveRecordedAt } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { PRESSURE_ORDER, pressureInverted } from './validation';

const HALVES = ['systolic_bp', 'diastolic_bp'] as const;

export type AppendPressurePairRequest = Omit<AppendMeasurementRequest, 'metricType' | 'value'> & { systolic: number; diastolic: number };
export type PressurePairResult = { ok: true; file: RoadmapFile; rows: Array<FileMeasurement | FileLabValue> } | EditRejection;

/**
 * Both halves of a new reading, `appendMeasurement`'s request with both
 * numbers in its `unit`. A day that already holds either half is refused
 * (`slot-occupied`, naming it): add the missing half alone, or correct.
 */
export function appendPressurePair(file: RoadmapFile, request: AppendPressurePairRequest): PressurePairResult {
  const { systolic, diastolic, ...rest } = request;
  const day = resolveRecordedAt(rest.recordedAt, rest);
  if (typeof day !== 'string') return day;
  const values = [systolic, diastolic];
  // Each half alone, on the record as it is: every refusal but the pair's own is the answer.
  const tries = HALVES.map((metricType, i) => appendMeasurement(file, { ...rest, metricType, value: values[i], recordedAt: day }));
  const refused = tries.find((tried): tried is EditRejection => !tried.ok && tried.message !== PRESSURE_NEEDS_BOTH);
  if (refused) return refused;
  // Both halves were refused only as lone: neither is held. A blood pressure is
  // mmHg in both unit systems, and any other unit was refused above, so the numbers are stored as given.
  if (pressureInverted(systolic, diastolic)) return { ok: false, reason: 'out-of-range', message: PRESSURE_ORDER };
  const written = bulkAppendValues(file, HALVES.map((metricType, i) => ({ kind: 'measurement' as const, metricType, value: values[i], recordedAt: day, source: rest.source ?? 'manual' })), rest.now);
  if (written.saved.length !== HALVES.length) return { ok: false, reason: 'invalid-value', message: written.measurementRefusals[0]?.message ?? PRESSURE_NEEDS_BOTH };
  return { ok: true, file: written.file, rows: written.saved };
}

/**
 * Core values given one by one (a list a person or agent typed): each as
 * `appendMeasurement` takes it, except a systolic and a diastolic on one
 * resolved day, which are one reading and land together. Each half first
 * meets its own checks, in its own unit. The first refusal stops it, with the
 * index of the value refused, and the record given is never changed.
 */
export function appendMeasurements(file: RoadmapFile, values: AppendMeasurementRequest[]): { ok: true; file: RoadmapFile } | (EditRejection & { index: number }) {
  const day = (v: AppendMeasurementRequest) => resolveRecordedAt(v.recordedAt, v);
  const partner = new Map<number, number>();
  values.forEach((v, i) => {
    if (v.metricType !== 'systolic_bp' || typeof day(v) !== 'string') return;
    const j = values.findIndex((w, k) => w.metricType === 'diastolic_bp' && !partner.has(k) && day(w) === day(v));
    if (j >= 0) partner.set(i, j).set(j, i);
  });
  let next = file;
  for (const [i, v] of values.entries()) {
    const j = partner.get(i);
    if (j !== undefined && v.metricType === 'diastolic_bp') continue; // written with its systolic
    const own = (j === undefined ? [] : [i, j]).map((k) => ({ k, tried: appendMeasurement(next, values[k]) }))
      .find(({ tried }) => !tried.ok && tried.message !== PRESSURE_NEEDS_BOTH);
    if (own && !own.tried.ok) return { ...own.tried, index: own.k };
    // Both halves passed alone, in mmHg (the only unit either system has), so the pair is written as given.
    const result = j === undefined ? appendMeasurement(next, v)
      : appendPressurePair(next, { now: v.now, latestDay: v.latestDay, source: v.source, recordedAt: day(v) as string, systolic: v.value, diastolic: values[j].value });
    if (!result.ok) return { ...result, index: i };
    next = result.file;
  }
  return { ok: true, file: next };
}
