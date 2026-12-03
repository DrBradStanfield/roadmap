/**
 * A blood pressure written as one reading: both halves on one day, or neither
 * (US-02 AC16, Brad 2026-12-04). A single append refuses a half on a day that
 * holds no other half (pressure-halves.ts); this is the door that writes a
 * new reading whole. Each half first meets the single append's own checks,
 * so a refusal reads as it always has; a day that held neither half then
 * takes both rows through `bulkAppendValues`, whose batch rule sees them land
 * together.
 */
import { appendMeasurement, type AppendMeasurementRequest, bulkAppendValues, type EditRejection, resolveRecordedAt } from './record-edits';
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
