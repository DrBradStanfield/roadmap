import { appendMeasurement, type AppendMeasurementRequest, type EditRejection, resolveRecordedAt } from './record-edits';
import { bulkAppendValues, type BulkRow } from './record-edits-bulk';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { PRESSURE_ORDER, pressureInverted } from './validation';

const HALVES = ['systolic_bp', 'diastolic_bp'] as const;

export type AppendPressurePairRequest = Omit<AppendMeasurementRequest, 'metricType' | 'value'> & { systolic: number; diastolic: number };
export type PressurePairResult = { ok: true; file: RoadmapFile; rows: Array<FileMeasurement | FileLabValue> } | EditRejection;

// Both halves on one day, or neither. If either is held, add the missing half alone or correct.
export function appendPressurePair(file: RoadmapFile, request: AppendPressurePairRequest): PressurePairResult {
  const { systolic, diastolic, ...rest } = request;
  const day = resolveRecordedAt(rest.recordedAt, rest);
  if (typeof day !== 'string') return day;
  const values = { systolic_bp: systolic, diastolic_bp: diastolic };
  const tries = HALVES.map((metricType) => appendMeasurement(file, { ...rest, metricType, value: values[metricType], recordedAt: day }));
  const refused = tries.find((tried): tried is EditRejection => !tried.ok && tried.message !== PRESSURE_NEEDS_BOTH);
  if (refused) return refused;
  // Blood pressure is in mmHg in both unit systems.
  if (pressureInverted(systolic, diastolic)) return { ok: false, reason: 'out-of-range', message: PRESSURE_ORDER };
  const written = bulkAppendValues(file, HALVES.map((metricType): BulkRow => ({ kind: 'measurement', metricType, value: values[metricType], recordedAt: day, source: rest.source ?? 'manual' })), rest.now);
  if (written.saved.length !== HALVES.length) return { ok: false, reason: 'invalid-value', message: written.measurementRefusals[0]?.message ?? PRESSURE_NEEDS_BOTH };
  return { ok: true, file: written.file, rows: written.saved };
}

// A refusal leaves the original record unchanged. The index identifies the rejected input.
export function appendMeasurements(file: RoadmapFile, values: AppendMeasurementRequest[]): { ok: true; file: RoadmapFile } | (EditRejection & { index: number }) {
  const day = (v: AppendMeasurementRequest) => resolveRecordedAt(v.recordedAt, v);
  const partner = new Map<number, { index: number; request: AppendMeasurementRequest }>();
  values.forEach((v, i) => {
    if (v.metricType !== 'systolic_bp' || typeof day(v) !== 'string') return;
    for (const [k, w] of values.entries()) {
      if (w.metricType !== 'diastolic_bp' || partner.has(k) || day(w) !== day(v)) continue;
      partner.set(i, { index: k, request: w }).set(k, { index: i, request: v });
      break;
    }
  });
  let next = file;
  for (const [i, v] of values.entries()) {
    const other = partner.get(i);
    if (other && v.metricType === 'diastolic_bp') continue;
    const own = (other ? [{ index: i, request: v }, other] : []).map(({ index, request }) => ({ index, tried: appendMeasurement(next, request) }))
      .find(({ tried }) => !tried.ok && tried.message !== PRESSURE_NEEDS_BOTH);
    if (own && !own.tried.ok) return { ...own.tried, index: own.index };
    // Both halves passed in their own unit above. mmHg is the only BP unit, so values pass as given.
    const recordedAt = other && day(v);
    if (recordedAt !== undefined && typeof recordedAt !== 'string') return { ...recordedAt, index: i };
    const result = !other ? appendMeasurement(next, v)
      : appendPressurePair(next, { now: v.now, latestDay: v.latestDay, source: v.source, recordedAt, systolic: v.value, diastolic: other.request.value });
    if (!result.ok) return { ...result, index: i };
    next = result.file;
  }
  return { ok: true, file: next };
}
