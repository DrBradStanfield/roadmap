// Values come in and go out in the user's units. The record stores SI.
import { createEmptyFile, type FileLabValue, type FileMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { ROADMAP_DOC } from '../../packages/health-core/src/roadmap-doc';
import type { ReminderHeader } from './contract-reminder-refusal';
import { SchemaTooNewError } from '../../packages/health-core/src/migrate';
import { appendMeasurement, correctValue, validDay } from '../../packages/health-core/src/record-edits';
import { updateProfile } from '../../packages/health-core/src/profile-edits';
import { stampProfile, upsertSupplement } from '../../packages/health-core/src/state-edits';
import { medicationSchema, zod3Message } from '../../packages/health-core/src/validation';
import { customSupplementAdd, supplementTaken } from '../../packages/health-core/src/input-form';
import { bloodTableReport, isCoreRow } from '../../packages/health-core/src/blood-tests';
import { importDeviceSamples } from '../../packages/health-core/src/device-import';
import { importHealthRecords, type HealthRecordsCounts } from '../../packages/health-core/src/health-records-import';
import { healthRecordsSummary } from '../../packages/health-core/src/health-records-summary';
import { applyFormEdit, supplementCheck } from './my-data-forms';
import { applyScreeningTestEdit } from '../../packages/health-core/src/screening-test-edits';
import { saveRecordMedication, type RecordDrugKey } from '../../packages/health-core/src/record-writes';
import { isEscalationKey } from '../../packages/health-core/src/upsert-schemas';
import { addByName, addSeriesValue } from './lab-adds';
import { isAlcoholAnswer } from '../../packages/health-core/src/types';
import { readableView } from '../../packages/health-core/src/readable-rows';
import { toCanonicalValue, type MetricType } from '../../packages/health-core/src/units';
import { cmToFeetInches, feetInchesToCm } from '../../packages/health-core/src/units-display';
import { detectUnitSystem } from '../../packages/health-core/src/units-locale';
import { applyPressure, CHANGED } from './blood-pressure';
import { applyChatEdit } from './chat-edits';
import { EDIT, type Edit, type RefusalReason } from './contract';
import { cellUnitFor, unitsOf, type UnitChoices } from '../../packages/health-core/src/record-display-units';
import { cellLabel, isLpaUnit, typedRangeError, type CellUnit } from '../../packages/health-core/src/cell-unit';
import type { ValueSubject } from '../../packages/health-core/src/plan-rows';
import { refusesTypedRange } from '../../packages/health-core/src/record-rows';

export const idOf = (subject: ValueSubject) => (subject.kind === 'lab' ? `lab:${subject.seriesKey}` : subject.kind === 'core' ? subject.metric : 'blood_pressure');

export type { Edit } from './contract';

const UNREADABLE_EDIT = 'This change could not be read, so it was not saved.';

export function parseEdit(editJson: string): { ok: true; edit: Edit } | { ok: false; reason: RefusalReason; message: string } {
  let raw: unknown;
  try { raw = JSON.parse(editJson); } catch { return { ok: false, reason: 'invalid-edit', message: UNREADABLE_EDIT }; }
  const parsed = EDIT.safeParse(raw);
  return parsed.success ? { ok: true, edit: parsed.data } : { ok: false, reason: 'invalid-edit', message: UNREADABLE_EDIT };
}

/** A refusal leaves the record as it was. `existingId` names the row holding the day. */
export type EditOutcome =
  // Health Records counts and added rows. Names and days, never a value.
  | { ok: true; file: RoadmapFile; healthRecords?: HealthRecordsCounts & ReturnType<typeof healthRecordsSummary> }
  | { ok: false; reason: RefusalReason; message: string; existingId?: string };

export const TOO_NEW_RECORD = 'A newer version of this app wrote this record. Update the app to open it.';
// HealthEngine shows these words as they are. Any other exception's text stays hidden.
export class Refusal extends Error {
  override name = 'Refusal';
  constructor(readonly reason: RefusalReason, message: string, readonly existingId?: string, readonly reminderHeader?: ReminderHeader) { super(message); }
}

export function refused(outcome: Extract<EditOutcome, { ok: false }>): never {
  throw new Refusal(outcome.reason, outcome.message, outcome.existingId);
}

// Unreadable rows and profile fields stay in the file. Edits and merges must use `readRecord`.
export function readView(text: string, now: string, deviceId: string): RoadmapFile {
  return readableView(readRecord(text, now, deviceId)).file;
}

// Refuse malformed records before migration. It could quietly empty them,
// and the next save would write over whatever the file held.
export function readRecord(text: string, now: string, deviceId: string): RoadmapFile {
  if (kept && kept.text === text && kept.deviceId === deviceId) return kept.file;
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Refusal('invalid-record', 'This file is not a health record.');
  }
  let file: RoadmapFile;
  try {
    file = ROADMAP_DOC.migrate(raw, { deviceId, now });
  } catch (error) {
    if (error instanceof SchemaTooNewError) throw new Refusal('record-too-new', TOO_NEW_RECORD);
    throw error;
  }
  kept = { text, deviceId, file: FREEZE_KEPT ? deepFreeze(file) : file, moved: movedBloodTests(raw, file) };
  return file;
}

export function movedBloodTests(stored: unknown, file: RoadmapFile): boolean {
  if (typeof stored !== 'object' || stored === null) return false;
  const rows = <T>(key: string): T[] => {
    const list = (stored as Record<string, unknown>)[key];
    return Array.isArray(list) ? list.filter((row): row is T => typeof row === 'object' && row !== null) : [];
  };
  const report = bloodTableReport({ measurements: rows<FileMeasurement>('measurements'), labValues: rows<FileLabValue>('labValues') }, file);
  return report.moved + report.folded > 0;
}

// Write the record once if reading it moved or folded blood tests.
export function movedRecord(text: string, now: string, deviceId: string): string | null {
  const file = readRecord(text, now, deviceId); // `kept` must belong to this text.
  return kept!.moved ? JSON.stringify(file) : null;
}

// Treat the shared read record as read-only. Never cache a write. Migration clamps counters.
// Migration uses `deviceId` for a missing `meta.lastDeviceId` and never depends on `now`.
let kept: { text: string; deviceId: string; file: RoadmapFile; moved: boolean } | null = null;

const FREEZE_KEPT = typeof process !== 'undefined' && !!process.env?.VITEST;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

export function newRecord(now: string, deviceId: string, locale: string, timeZone: string): RoadmapFile {
  const file = createEmptyFile({ deviceId, now });
  return { ...file, profile: { ...file.profile, unitSystem: detectUnitSystem(locale, timeZone) } };
}

export function applyEdit(file: RoadmapFile, edit: Edit, now: string, choices: UnitChoices = {}): EditOutcome {
  const system = unitsOf(file);
  switch (edit.kind) {
    case 'profile': {
      const { kind: _kind, height, heightFeet, heightInches, ...rest } = edit;
      let heightCm = height === undefined ? undefined : toCanonicalValue('height', height, system);
      if (heightFeet !== undefined || heightInches !== undefined) {
        if (!Number.isInteger(heightFeet) || !Number.isInteger(heightInches) || heightFeet! < 0 || heightInches! < 0 || heightInches! > 11) {
          return { ok: false, reason: 'invalid-value', message: 'Height is whole feet and 0 to 11 inches.' };
        }
        const shown = typeof file.profile.heightCm === 'number' ? cmToFeetInches(file.profile.heightCm) : undefined;
        // Leave unchanged wheels alone so 178 cm never becomes 177.8.
        if (shown?.feet === heightFeet && shown?.inches === heightInches) {
          if (Object.keys(rest).length === 0) return { ok: true, file };
        } else {
          heightCm = feetInchesToCm(heightFeet!, heightInches!);
        }
      }
      const outcome = updateProfile(file, { ...rest, ...(heightCm === undefined ? null : { heightCm }) }, now);
      if (outcome.status !== 'ok') return { ok: false, reason: 'invalid-value', message: (outcome.status === 'rejected' && outcome.message) || outcome.text };
      return { ok: true, file: outcome.file ?? file };
    }
    case 'units': {
      if (edit.unitSystem !== 'si' && edit.unitSystem !== 'conventional') {
        return { ok: false, reason: 'invalid-value', message: 'Units are metric or US.' };
      }
      if (edit.unitSystem === file.profile.unitSystem) return { ok: true, file };
      return { ok: true, file: stampProfile(file, { unitSystem: edit.unitSystem }, now) };
    }
    case 'alcohol': {
      if (edit.alcohol !== null && !isAlcoholAnswer(edit.alcohol)) {
        return { ok: false, reason: 'invalid-value', message: 'Alcohol is "none", "drinks" or not answered.' };
      }
      // Clearing an answer writes null so the change merges as a write.
      if (edit.alcohol === (file.profile.alcohol ?? null)) return { ok: true, file };
      return { ok: true, file: stampProfile(file, { alcohol: edit.alcohol }, now) };
    }
    case 'lpaUnit': {
      if (!isLpaUnit(edit.unit)) {
        return { ok: false, reason: 'invalid-value', message: 'Lp(a) is in nmol/L, mg/dL or mg/L.' };
      }
      if (edit.unit === file.profile.lpaUnit) return { ok: true, file };
      return { ok: true, file: stampProfile(file, { lpaUnit: edit.unit }, now) };
    }
    case 'add': {
      const unit = cellUnitFor(file, edit.metric, choices);
      const shownRange = typedRangeRefusal(edit.metric, edit.value, unit);
      if (shownRange) return shownRange;
      const result = appendMeasurement(file, {
        // Typed in the unit the row shows. Lp(a) has its own unit.
        metricType: edit.metric, value: edit.value, unit: cellLabel(edit.metric as MetricType, unit), recordedAt: edit.day, now,
      });
      if (result.ok) return { ok: true, file: result.file };
      return { ok: false, reason: result.reason, message: result.message, ...(result.existing ? { existingId: result.existing.id } : null) };
    }
    case 'correct': {
      const core = file.labValues.find((row) => row.id === edit.id && isCoreRow(row));
      const metric = core?.metricName ?? file.measurements.find((row) => row.id === edit.id)?.metricType;
      const shown = metric && cellUnitFor(file, metric, choices);
      const shownRange = shown && typedRangeRefusal(metric!, edit.value, shown);
      if (shownRange) return shownRange;
      const result = correctValue(file, { id: edit.id, newValue: edit.value, unit: shown && cellLabel(metric as MetricType, shown), now });
      if (result.ok) return { ok: true, file: result.file };
      const gone = result.reason === 'not-active' || result.reason === 'not-found';
      return { ok: false, reason: result.reason, message: gone ? CHANGED : result.message };
    }
    case 'medication': {
      const checked = medicationSchema.safeParse(edit, { error: zod3Message });
      if (!checked.success) return { ok: false, reason: 'invalid-value', message: checked.error.issues[0]?.message ?? 'Not a medication.' };
      const { medicationKey, drugName, doseValue = null, doseUnit = null } = checked.data;
      if (isEscalationKey(medicationKey)) return { ok: false, reason: 'invalid-value', message: 'Not a medication.' };
      return { ok: true, file: saveRecordMedication(file, { medicationKey: medicationKey as RecordDrugKey, drugName, doseValue, doseUnit }, now).file };
    }
    case 'supplement': {
      const held = file.supplements.find((row) => row.supplementKey === edit.supplementKey);
      const checked = supplementCheck(held, edit.supplementName).safeParse(edit, { error: zod3Message });
      if (!checked.success || !checked.data.status) {
        return { ok: false, reason: 'invalid-value', message: checked.success ? 'A supplement is active or stopped.' : checked.error.issues[0]?.message ?? 'Not a supplement.' };
      }
      const { supplementKey, supplementName } = edit;
      const { doseValue = null, doseUnit = null, status, startedAt } = checked.data;
      if (startedAt !== undefined && (Number.isNaN(Date.parse(startedAt)) || validDay(startedAt, { now }) === null)) {
        return { ok: false, reason: 'invalid-date', message: 'A supplement starts on a real day, today or before.' };
      }
      // Stopping an unknown key would create a stopped row out of nothing.
      if (status === 'stopped' && !file.supplements.some((row) => row.supplementKey === supplementKey)) {
        return { ok: false, reason: 'not-found', message: 'There is no such supplement to stop.' };
      }
      return { ok: true, file: upsertSupplement(file, { supplementKey, supplementName, doseValue, doseUnit, status, startedAt }, now).file };
    }
    case 'bloodPressure':
      return applyPressure(file, edit, now);
    case 'appleHealth':
      return { ok: true, file: importDeviceSamples(file, edit.samples, { now, source: 'apple_health' }).file };
    case 'healthRecords': {
      const { file: next, counts } = importHealthRecords(file, edit.records, { now });
      return { ok: true, file: next, healthRecords: { ...counts, ...healthRecordsSummary(file, next) } };
    }
    case 'customSupplement':
      // Adding a name again must keep its dose.
      if (supplementTaken(edit.name, file.supplements)) return { ok: true, file };
      return applyEdit(file, { kind: 'supplement', ...customSupplementAdd(edit.name, file.supplements), status: 'active' }, now);
    case 'medicationField':
    case 'medicine':
    case 'screening':
      return applyFormEdit(file, edit, now);
    case 'screeningTest':
    case 'screeningTestCorrect':
    case 'screeningTestRetract':
      return applyScreeningTestEdit(file, edit, now);
    case 'labAdd':
      return addSeriesValue(file, edit, now);
    case 'labAddName':
      return addByName(file, edit, now, choices);
    case 'chatEdits':
    case 'chatUndo':
      return applyChatEdit(file, edit, now, choices);
  }
}

// The shown bound decides in the unit typed. PSA keeps the record's range and words.
function typedRangeRefusal(metric: string, typed: number, unit: CellUnit): EditOutcome | null {
  const words = refusesTypedRange(metric) && typedRangeError(metric, typed, unit);
  return words ? { ok: false, reason: 'out-of-range', message: words } : null;
}
