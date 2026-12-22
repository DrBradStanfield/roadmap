import type { MoveRejection } from '@roadmap/health-core/record-edits';
import type { RecordSession } from '@roadmap/health-core/record-session';
import { birthInFuture, type MeasurementSource, inputRangeFault } from '@roadmap/health-core/validation';
import { stampProfile } from '@roadmap/health-core/state-edits';
import { PREFILL_FIELDS, type ApiMeasurement } from '@roadmap/health-core/mappings';
import type { RoadmapProfile, FileLabValue, FileMeasurement } from '@roadmap/health-core/roadmap-file';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { Comparator } from '@roadmap/health-core/lab-limits';
import { readableView } from '@roadmap/health-core/readable-rows';

/** `changed`: row gone or replaced. `invalid`: outside metric range. `refused`: lab value past plausible range.
 *  `erasing`: deletion running. `erased`: editor holds an older erase. `error`: no record open. */
export type CorrectStatus = 'ok' | 'changed' | 'invalid' | 'error' | 'erasing' | 'erased' | { refused: string };
/** `changed`: the test on that day is not what the page showed. */
export type MoveOutcome = { status: 'ok' | 'changed' | 'error' } | { status: 'invalid'; refusal: MoveRejection };
// The year and month judged to be in the future.
export interface BirthRefusal { birthYear: number; birthMonth: number | undefined }
// Out-of-range fields are never written. The rest can still save.
export type ProfileRangeRefusal = Partial<Record<keyof HealthInputs, string>>;
// `ok: false` means the erase refused the save.
// `added` counts new rows only, never corrections or refused numbers.
export type ProfileSave = { ok: false } | { ok: true; birthRefused: BirthRefusal | null; added: ApiMeasurement[]; refused?: ProfileRangeRefusal };
// Set `correctsId` only when the reviewer chose Replace on an occupied slot.
// It turns a skip into a FHIR correction. Save limits with their printed comparator.
export interface BulkMeasurementInput {
  metricType: string; value: number; recordedAt: string; source: MeasurementSource; correctsId?: string; comparator?: Comparator;
}

export function valueView(row: FileMeasurement | FileLabValue): ApiMeasurement {
  if (!('metricName' in row)) return row as ApiMeasurement;
  const { metricName, unit: _unit, referenceLow: _low, referenceHigh: _high, core: _core, ...rest } = row;
  return { ...rest, metricType: metricName } as ApiMeasurement;
}

export function applyProfileChanges(session: RecordSession, current: Partial<HealthInputs>, previous: Partial<HealthInputs>, erase: string, outOfRange: ProfileRangeRefusal = {}): BirthRefusal | null {
    const changes: Record<string, unknown> = {};
    for (const field of [...PREFILL_FIELDS, 'unitSystem'] as const) {
      // Keep cleared fields as null so the field stamp carries the clear.
      if (current[field] !== previous[field]) changes[field] = current[field] ?? null;
      const fault = inputRangeFault(field, changes[field]);
      if (fault) { delete changes[field]; outOfRange[field] = fault; }
    }
    // Check both the typed and merged dates in case another device changed one half.
    // A year alone uses January. A future date rules out writing either half.
    const future = (p: { birthYear?: number | null; birthMonth?: number | null }): BirthRefusal | null =>
      p.birthYear != null && birthInFuture(p.birthYear, p.birthMonth ?? 1, new Date())
        ? { birthYear: p.birthYear, birthMonth: p.birthMonth ?? undefined }
        : null;
    const refused = 'birthYear' in changes || 'birthMonth' in changes
      ? future(current) ?? future({ ...readableView(session.file).file.profile, ...changes })
      : null;
    if (refused) { delete changes.birthYear; delete changes.birthMonth; }
    if (Object.keys(changes).length === 0) return refused;
    // Stamp only changed fields. Even a profile-only edit must schedule a save.
    session.edit((file) => stampProfile(file, changes as Partial<RoadmapProfile>, new Date().toISOString()), erase);
    return refused;
}
