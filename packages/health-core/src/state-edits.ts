// History is append-only. An identical re-save writes none.
// Advance `meta.updatedAt` or `migrate.ts` would rewind the row just written.
import { answerAbout, endedFollowup, screeningFieldName } from './file-inputs';
import { classifyMedicationChange, classifySupplementChange } from './history-change';
import { screeningRange } from './mappings';
import { laterStamp } from './merge';
import { stampFields } from './merge-fields';
import { commaQuestion, parseLocalisedNumber } from './parseNumber';
import { newId, stampUpdatedAt } from './record-edits';
import { screeningDate } from './screening-inputs';
import { mergeOptIn, ownRow } from './reminder-rows';
import { SCREENING_RULES, asksEachResult, followupPerTest, followupStatusKey, readScreening } from './screening-rules';
import type { FileMedication, FileScreenings, FileSupplement, HistoryChangeType, ReminderTokenRow, RoadmapFile, RoadmapProfile } from './roadmap-file';

export interface StateEditResult {
  // The file passed in is never mutated.
  file: RoadmapFile;
  changeType: HistoryChangeType | null;
}

// For merge, `updatedAt` must never go backwards and `lamport` goes up by one on every edit.
function upsert<T extends { id: string; updatedAt: string; lamport?: number }>(
  rows: T[],
  matches: (row: T) => boolean,
  make: () => Omit<T, 'updatedAt' | 'lamport'>,
  update: (row: T) => Partial<T>,
  now: string,
): T[] {
  const index = rows.findIndex(matches);
  if (index === -1) return [...rows, { ...(make() as T), updatedAt: now, lamport: 0 }];
  const row = rows[index];
  if (!row) throw new Error('Expected the matched row');
  const next = { ...row, ...update(row), updatedAt: laterStamp(now, row.updatedAt), lamport: (row.lamport ?? 0) + 1 };
  return rows.map((r, i) => (i === index ? next : r));
}

export interface MedicationSave {
  medicationKey: string;
  drugName: string;
  doseValue: number | null;
  doseUnit: string | null;
}

// An escalation key's answer writes no history.
export function upsertMedication(file: RoadmapFile, save: MedicationSave, now: string): StateEditResult {
  const { medicationKey, drugName, doseValue, doseUnit } = save;
  const prev = file.medications.find((m) => m.medicationKey === medicationKey);
  const changeType = classifyMedicationChange(prev, save);
  const medications = upsert<FileMedication>(
    file.medications,
    (m) => m.medicationKey === medicationKey,
    () => ({ id: newId(), medicationKey, drugName, doseValue, doseUnit }),
    () => ({ drugName, doseValue, doseUnit }),
    now,
  );
  const medicationHistory = changeType
    ? [...file.medicationHistory, { id: newId(), medicationKey, drugName, doseValue, doseUnit, changeType, updatedAt: now }]
    : file.medicationHistory;
  return { file: stampUpdatedAt({ ...file, medications, medicationHistory }, now), changeType };
}

export interface SupplementSave {
  supplementKey: string;
  supplementName: string;
  doseValue: number | null;
  doseUnit: string | null;
  status: FileSupplement['status'];
  // A new row without one starts now. An edit keeps its own.
  startedAt?: string | undefined;
}

// Stopping is a save with `status: 'stopped'` so the merge carries it. Never remove the row.
export function upsertSupplement(file: RoadmapFile, save: SupplementSave, now: string): StateEditResult {
  const { supplementKey, supplementName, doseValue, doseUnit, status, startedAt } = save;
  const prev = file.supplements.find((s) => s.supplementKey === supplementKey);
  const changeType = classifySupplementChange(prev, save);
  const supplements = upsert<FileSupplement>(
    file.supplements,
    (s) => s.supplementKey === supplementKey,
    () => ({ id: newId(), supplementKey, supplementName, doseValue, doseUnit, status, startedAt: startedAt ?? now }),
    () => ({ supplementName, doseValue, doseUnit, status }),
    now,
  );
  const supplementHistory = changeType
    ? [...file.supplementHistory, {
        id: newId(), supplementKey, supplementName, doseValue, doseUnit, status,
        startedAt: prev?.startedAt ?? startedAt ?? now, changeType, updatedAt: now,
      }]
    : file.supplementHistory;
  return { file: stampUpdatedAt({ ...file, supplements, supplementHistory }, now), changeType };
}

// Name only changed fields so a concurrent edit of another field is kept.
export function stampProfile(file: RoadmapFile, changes: Partial<RoadmapProfile>, now: string): RoadmapFile {
  return stampUpdatedAt({ ...file, profile: stampFields(file.profile, changes, now) }, now);
}

// A blank number clears the field. A refusal must never clear it.
// Plain numbers save even out of range. Range errors are the form's to show.
export function setScreening(file: RoadmapFile, screeningKey: string, value: string, now: string, stamp = stampFields): RoadmapFile {
  const range = screeningRange(screeningKey);
  const parsed = !range ? value : value.trim() === '' ? null : parseLocalisedNumber(value, range);
  const groupedOut = typeof parsed === 'number' && commaQuestion(value) !== null && (parsed < range!.min || parsed > range!.max);
  if (parsed === undefined || groupedOut) return file;
  // The status blanked a follow-up month in its own write. One more could make an older "Not having it" count. And beside a follow-up with no month,
  // the test's month saved again is no new test. Every other save of the same month counts: a merge must know which device spoke last.
  const of = (key: string) => readScreening(file.screenings, key), held = of(screeningKey);
  if (SCREENING_RULES.some((r) => (screeningKey === `${r.id}_followup_date` ? asksEachResult(r) && !value && !held
    : !screeningDate(of(`${r.id}_followup_date`)) && screeningKey === r.dateKey && value.length === 7 && held.startsWith(value) && followupPerTest(r, of(followupStatusKey(r)))))) return file;
  // Stamp only this answer or the merge could discard it or overwrite other answers.
  const answer = { ...endedFollowup(file, screeningKey, value), [screeningFieldName(screeningKey)]: parsed } as Partial<FileScreenings>;
  const screenings = stamp(file.screenings, answer, now, answerAbout(screeningKey, value));
  return stampUpdatedAt({ ...file, screenings }, laterStamp(now, screenings.updatedAt));
}

export type ReminderRowFields = Omit<ReminderTokenRow, 'updatedAt' | 'lamport'>;

// Stamp past the erase marker and every row's clock.
// A cancelled row keeps its address. If blank, a stale active row would win a clock tie.
export function setReminderRow(file: RoadmapFile, fields: ReminderRowFields, now: string): RoadmapFile {
  const optIn = file.reminderOptIn;
  const clocks = optIn ? [optIn, ...(optIn.tokens ?? [])] : [];
  const updatedAt = clocks.reduce((at, row) => laterStamp(at, row.updatedAt), now);
  const lamport = Math.max(0, ...clocks.map((row) => row.lamport ?? 0)) + 1;
  // A caller that spread a read opt-in must not bring in its list.
  return stampUpdatedAt({ ...file, reminderOptIn: mergeOptIn(optIn, { ...ownRow(fields), updatedAt, lamport }) }, now);
}
